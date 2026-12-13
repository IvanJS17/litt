import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import enUS from "../messages/en-US.json";
import esMX from "../messages/es-MX.json";

// Class guard: what LiTT sends in WhatsApp.
//
// Since layer 6 (C6-5) Donna DOES write in a client's WhatsApp group: only when the matter's switch «Donna responde en este grupo» is
// on, only to an authorized person of the client who mentions her or replies to her, and the answer a lawyer approved in a «Consulta
// del cliente» request. Every other thing from W-3 is unchanged (LiTT reads, stores and makes requests). A text that says LiTT never
// writes, sends or answers in the group, or only reads, is therefore false. It stayed in the setup guide for a while after the door
// shipped, because nothing compared the words with the product.
//
// The denylist is scoped on purpose: to the WhatsApp / client-door message keys and to the two WhatsApp docs. Other surfaces (email
// intake, triage, the radar, the retainer report) still say, truthfully, that they send nothing to the client; they are not checked
// here. «Probar como cliente» (`clientAssistant`) is left out for the same reason: its «No se envía nada» is true for the test screen.
// If this fails, do not weaken the pattern: fix the text to the rule above.

type Tree = { [key: string]: string | Tree };

const SCOPED_KEYS = [
    "whatsapp",
    "clientWhatsappSwitch",
    "clientAnswerCap",
    "clientAuthorized",
    "clientAnswer",
    "clientLibrary",
    "clientLibraryAnswers",
];

function leaves(tree: Tree, prefix: string): [string, string][] {
    return Object.entries(tree).flatMap(([key, value]) =>
        typeof value === "string" ? [[`${prefix}.${key}`, value] as [string, string]] : leaves(value, `${prefix}.${key}`),
    );
}

const scoped = (catalog: Tree): [string, string][] => SCOPED_KEYS.flatMap((key) => leaves(catalog[key] as Tree, key));

// A sentence that says LiTT / Donna never writes, sends or answers (or only reads), about the group, the client or WhatsApp.
const NEVER_SENDS = [
    /\bnunca\s+(escribe|env[ií]a|responde|contesta|publica)\b/i,
    /\bno\s+(escribe|env[ií]a|responde|contesta)\s+(nada|en el grupo|al cliente|a nadie)/i,
    /\bs[oó]lo\s+lee\b|\bsolo\s+lee\b/i,
    /\bnever\s+(writes?|sends?|repl(y|ies)|answers?|posts?)\b/i,
    /\bdoes\s*(not|n't)\s+(reply|write|send|answer)\b/i,
    /\bread-only\b/i,
    /\bonly\s+reads\b/i,
];
const ABOUT_GROUP_OR_CLIENT = /grupo|cliente|whatsapp|\bgroup\b|\bclient\b/i;

// «Con 0, Donna no responde nunca» / «With 0, Donna never answers» is the answer cap at zero: true, and about the cap, not the group.
const CAP_AT_ZERO = /^clientAnswerCap\.zeroNote$/;

function offenders(catalog: Tree): string[] {
    return scoped(catalog).flatMap(([key, text]) =>
        CAP_AT_ZERO.test(key)
            ? []
            : text
                  .split(/(?<=[.!?])\s+/)
                  .filter((sentence) => ABOUT_GROUP_OR_CLIENT.test(sentence) && NEVER_SENDS.some((p) => p.test(sentence)))
                  .map((sentence) => `${key}: ${sentence}`),
    );
}

describe("what the WhatsApp texts say LiTT sends", () => {
    it("scans something", () => {
        expect(scoped(esMX as Tree).length).toBeGreaterThan(100);
        expect(scoped(enUS as Tree).length).toBeGreaterThan(100);
    });

    it("no es-MX WhatsApp or client-door message says LiTT never writes, sends or answers in the group, or only reads", () => {
        expect(offenders(esMX as Tree)).toEqual([]);
    });

    it("no en-US WhatsApp or client-door message says LiTT never writes, sends or answers in the group, or only reads", () => {
        expect(offenders(enUS as Tree)).toEqual([]);
    });

    it("the setup guide says when Donna writes in the group (both languages)", () => {
        expect((esMX as Tree & { whatsapp: { guide: { now: { body: string } } } }).whatsapp.guide.now.body).toMatch(/Donna responde en este grupo/);
        expect((enUS as Tree & { whatsapp: { guide: { now: { body: string } } } }).whatsapp.guide.now.body).toMatch(/Donna responde en este grupo/);
    });

    it("the permission texts name the owner or editor and exclude people in training (both languages)", () => {
        const readOnly = (catalog: Tree) =>
            ["clientLibrary", "clientAuthorized", "clientWhatsappSwitch", "clientAnswerCap"].map(
                (key) => [key, (catalog[key] as Record<string, string>).readOnly] as const,
            );
        for (const [key, text] of readOnly(esMX as Tree)) {
            expect(text, `es-MX ${key}.readOnly`).toMatch(/propietarios y editores/);
            expect(text, `es-MX ${key}.readOnly`).toMatch(/en formación/);
        }
        for (const [key, text] of readOnly(enUS as Tree)) {
            expect(text, `en-US ${key}.readOnly`).toMatch(/owners and editors/);
            expect(text, `en-US ${key}.readOnly`).toMatch(/in training/);
        }
    });

    it("the WhatsApp and client-library docs do not say LiTT never writes in the group or that nothing reaches the client", () => {
        const stale = [
            /\bLiTT never (writes|sends|replies|answers)\b/i,
            /\bnever (writes|sends|posts) (anything )?(in|to) the (client's |matter's |assigned )?group\b/i,
            /\bDonna (never|does not|doesn't) (writes?|sends?|repl(y|ies)|answers?) (in|to) the (client's |matter's |assigned )?group\b/i,
            /\bnunca escribe en el grupo\b/i,
            /\bread-only (channel|door|number|link)\b/i,
            /\bnothing reaches the client yet\b/i,
            /\bnothing sends them anything\b/i,
        ];
        const hits: string[] = [];
        for (const file of ["docs/whatsapp.md", "docs/client-library.md"]) {
            const text = readFileSync(resolve(__dirname, "../../..", file), "utf8");
            for (const [index, line] of text.split("\n").entries())
                for (const pattern of stale) if (pattern.test(line)) hits.push(`${file}:${index + 1} ${pattern}`);
        }
        expect(hits).toEqual([]);
    });
});
