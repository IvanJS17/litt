import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import enUS from "../messages/en-US.json";
import esMX from "../messages/es-MX.json";
import allowlistFile from "./whatsappTruth.allowlist.json";

// Class guard: what LiTT sends in WhatsApp.
//
// Since layer 6 (C6-5) Donna DOES write in a client's WhatsApp group: only when the matter's switch («Donna responde en este grupo» /
// «Donna answers in this group») is on, only to an authorized person of the client who mentions her or replies to her, and the answer
// a lawyer approved in a «Consulta del cliente» / «Client question» request. Everything else from W-3 is unchanged (LiTT reads, stores
// and makes requests). A text that says LiTT never writes, sends or answers in the group is therefore false; one stayed in the setup
// guide after the door shipped because nothing compared the words with the product.
//
// A list of forbidden phrases always leaks («jamás escribe», «no manda nada al grupo»…), so the rule is by CLASS: in the WhatsApp and
// client-door message keys (both locales) and in docs/whatsapp.md and docs/client-library.md, every sentence that has a negation near a
// sending verb and talks about the group, the client or WhatsApp is a statement about what LiTT does not send. Each one must be in
// whatsappTruth.allowlist.json (exact text, where it lives, and why it is true). A new negative sentence fails here until someone reads
// it and either fixes it or adds it there with its reason. Do not widen the allowlist to make a false sentence pass.
//
// Out of scope on purpose: other surfaces (email intake, triage, radar, retainer report) that truthfully send nothing to the client, and
// «Probar como cliente» (`clientAssistant`), whose «No se envía nada» is true for the test screen.

type Tree = { [key: string]: string | Tree };
type Entry = { where: string; text: string; reason: string };

const SCOPED_KEYS = [
    "whatsapp",
    "clientWhatsappSwitch",
    "clientAnswerCap",
    "clientAuthorized",
    "clientAnswer",
    "clientLibrary",
    "clientLibraryAnswers",
];
const DOCS = ["docs/whatsapp.md", "docs/client-library.md"];
const WINDOW = 6; // words between the negation and the verb

const NEGATION = /^(no|nunca|jam[aá]s|ni|tampoco|not|never|nothing|\w+n't)$/i;
const SENDING = /^(escrib[\wáéíóúñ]*|env[ií][\wáéíóúñ]*|mand[\wáéíóúñ]*|respond[\wáéíóúñ]*|contest[\wáéíóúñ]*|avis[\wáéíóúñ]*|notific[\wáéíóúñ]*|writ[\wáéíóúñ]*|send[\wáéíóúñ]*|sent|repl[\wáéíóúñ]*|answer[\wáéíóúñ]*|messag[\wáéíóúñ]*|notif[\wáéíóúñ]*)$/i;
const TARGET = /grupo|cliente|whatsapp|group|client/i;

/** Sentences with a negation within WINDOW words of a sending verb that also name the group, the client or WhatsApp. */
function negativeSentences(text: string): string[] {
    return text
        .split(/(?<=[.!?])\s+|\n\s*\n|\n(?=[-|#*0-9])/)
        .map((sentence) => sentence.trim().replace(/\s+/g, " "))
        .filter((sentence) => {
            if (!TARGET.test(sentence)) return false;
            const words = sentence.match(/[\wáéíóúñÁÉÍÓÚÑ']+/g) ?? [];
            const negations = words.flatMap((w, i) => (NEGATION.test(w) ? [i] : []));
            const verbs = words.flatMap((w, i) => (SENDING.test(w) ? [i] : []));
            return negations.some((n) => verbs.some((v) => Math.abs(n - v) <= WINDOW));
        });
}

function leaves(tree: Tree, prefix: string): [string, string][] {
    return Object.entries(tree).flatMap(([key, value]) =>
        typeof value === "string" ? [[`${prefix}.${key}`, value] as [string, string]] : leaves(value, `${prefix}.${key}`),
    );
}
const scoped = (catalog: Tree): [string, string][] => SCOPED_KEYS.flatMap((key) => leaves(catalog[key] as Tree, key));
const read = (file: string): string => readFileSync(resolve(__dirname, "../../..", file), "utf8");
const at = (catalog: Tree, path: string): string =>
    path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], catalog) as string;

function found(): Entry[] {
    const out: Entry[] = [];
    for (const [locale, catalog] of [["es-MX", esMX], ["en-US", enUS]] as const)
        for (const [key, text] of scoped(catalog as Tree)) for (const s of negativeSentences(text)) out.push({ where: `${locale}:${key}`, text: s, reason: "" });
    for (const file of DOCS) for (const s of negativeSentences(read(file))) out.push({ where: file, text: s, reason: "" });
    return out;
}
const id = (e: { where: string; text: string }) => `${e.where}\u0000${e.text}`;
const allowlist = allowlistFile as Entry[];

describe("what the WhatsApp texts say LiTT sends", () => {
    it("scans something", () => {
        expect(scoped(esMX as Tree).length).toBeGreaterThan(100);
        expect(scoped(enUS as Tree).length).toBeGreaterThan(100);
        expect(DOCS.every((file) => read(file).length > 10_000)).toBe(true);
    });

    it("every negative statement about sending to the group, the client or WhatsApp has been reviewed (allowlist)", () => {
        const allowed = new Set(allowlist.map(id));
        expect(found().filter((e) => !allowed.has(id(e))).map((e) => `${e.where}: ${e.text}`)).toEqual([]);
    });

    it("the allowlist has no stale entry and each one says why it is true", () => {
        const present = new Set(found().map(id));
        expect(allowlist.filter((e) => !present.has(id(e))).map((e) => `${e.where}: ${e.text}`)).toEqual([]);
        expect(allowlist.filter((e) => e.reason.trim().length < 15).map((e) => e.where)).toEqual([]);
        expect(new Set(allowlist.map(id)).size).toBe(allowlist.length);
    });

    it("the detector catches the phrasings that leaked past the first denylist", () => {
        const cases = [
            "LiTT no escribe ni responde en el grupo.",
            "LiTT jamás escribe en el grupo.",
            "LiTT no envía mensajes al grupo.",
            "LiTT no manda nada al grupo.",
            "LiTT nunca le escribe al cliente.",
            "Donna no contesta en WhatsApp.",
            "LiTT does not write or reply in the group.",
            "LiTT never writes in the group.",
            "LiTT does not send messages to the group.",
            "LiTT sends nothing to the group.",
            "LiTT never writes to the client.",
            "Donna doesn't answer on WhatsApp.",
            "LiTT never writes to the group or answers the client.",
            "LiTT nunca escribe en el grupo ni responde al cliente.",
        ];
        for (const text of cases) expect(negativeSentences(text), text).toHaveLength(1);
        // And it does not flag a sentence that is not negative.
        expect(negativeSentences("Donna responde en el grupo si un abogado lo activa.")).toEqual([]);
        expect(negativeSentences("Donna answers in the group when a lawyer turns it on.")).toEqual([]);
    });

    it("no message says LiTT only reads (a statement without a negation)", () => {
        const only = /\bs[oó]lo\s+lee\b|\bsolo\s+lee\b|\bread-only\b|\bonly\s+reads\b/i;
        const hits = [esMX, enUS].flatMap((catalog) => scoped(catalog as Tree).filter(([, text]) => only.test(text)).map(([key]) => key));
        expect(hits).toEqual([]);
    });

    it("the setup guide names the switch and the request type with the catalog's own labels, and states the conditions (both languages)", () => {
        const spec = [
            { name: "es-MX", catalog: esMX as Tree, conditions: [/autorizad/i, /mencion/i, /responda a un mensaje/i, /aprob/i] },
            { name: "en-US", catalog: enUS as Tree, conditions: [/authorized/i, /mentions/i, /replies to one of her messages/i, /approved/i] },
        ];
        for (const { name, catalog, conditions } of spec) {
            const guide = at(catalog, "whatsapp.guide.now.body");
            // The labels are READ from the same catalog, so renaming one can never leave the guide stale.
            const labels = [at(catalog, "clientWhatsappSwitch.title"), at(catalog, "clientWhatsappSwitch.label"), at(catalog, "requests.typeSeed.client_query")];
            expect(guide, `${name} switch`).toContain(`«${labels[0]}»`);
            expect(labels[0], name).toBe(labels[1]);
            expect(guide, `${name} request type`).toContain(`«${labels[2]}»`);
            for (const condition of conditions) expect(guide, `${name} ${condition}`).toMatch(condition);
        }
        // A label of the other language in a scoped English text is a stale guide too.
        const spanishLabels = [at(esMX as Tree, "clientWhatsappSwitch.title"), at(esMX as Tree, "requests.typeSeed.client_query")];
        const leaked = scoped(enUS as Tree).filter(([, text]) => spanishLabels.some((label) => text.includes(label))).map(([key]) => key);
        expect(leaked).toEqual([]);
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

    it("the docs do not say that nothing reaches the client or that nothing sends them anything", () => {
        const stale = [/\bnothing reaches the client yet\b/i, /\bnothing sends them anything\b/i];
        const hits = DOCS.flatMap((file) => read(file).split("\n").flatMap((line, i) => (stale.some((p) => p.test(line)) ? [`${file}:${i + 1}`] : [])));
        expect(hits).toEqual([]);
    });
});
