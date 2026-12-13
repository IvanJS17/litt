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
    "clientConversations",
    "clientAuthorized",
    "clientAnswer",
    "clientLibrary",
    "clientLibraryAnswers",
];
// `errors.code` is a catalog-wide map: only its WhatsApp / client-door codes are in scope.
const SCOPED_ERROR_CODE = /^(client_|whatsapp)/;
// docs/README.md and docs/PROJECT_STATUS.md are long, mostly about other things: only their sentences that name WhatsApp or the client's
// door pass through the same sentence rule (the sentence must also name the group, the client or WhatsApp, as everywhere).
const DOCS = ["docs/whatsapp.md", "docs/client-library.md", "docs/README.md", "docs/PROJECT_STATUS.md"];
const WINDOW = 10; // words between the negation and the verb (Spanish is wordy: «no se le envía nunca ningún mensaje …»)

const NEGATION = /^(no|nunca|jam[aá]s|ni|tampoco|ning[uú]n[oa]?|nadie|not|never|nothing|unable|cannot|can't|\w+n't)$/i;
const SENDING = /^(compart[\wáéíóúñ]*|public[\wáéíóúñ]*|recib[\wáéíóúñ]*|lleg[\wáéíóúñ]*|sal[ei][\wáéíóúñ]*|post[\wáéíóúñ]*|share[\wáéíóúñ]*|deliver[\wáéíóúñ]*|mensaj[\wáéíóúñ]*|respuest[\wáéíóúñ]*|escrib[\wáéíóúñ]*|env[ií][\wáéíóúñ]*|mand[\wáéíóúñ]*|respond[\wáéíóúñ]*|contest[\wáéíóúñ]*|avis[\wáéíóúñ]*|notific[\wáéíóúñ]*|writ[\wáéíóúñ]*|send[\wáéíóúñ]*|sent|repl[\wáéíóúñ]*|answer[\wáéíóúñ]*|messag[\wáéíóúñ]*|notif[\wáéíóúñ]*)$/i;
const TARGET = /grupo|cliente|whatsapp|group|client/i;

/** Sentences with a negation within WINDOW words of a sending verb that also name the group, the client or WhatsApp. */
function negativeSentences(text: string, only?: RegExp): string[] {
    return text
        .split(/(?<=[.!?])\s+|\n\s*\n|\n(?=[-|#*0-9])/)
        .map((sentence) => sentence.trim().replace(/\s+/g, " "))
        .filter((sentence) => {
            if (only && !only.test(sentence)) return false;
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
const scoped = (catalog: Tree): [string, string][] => [
    ...SCOPED_KEYS.flatMap((key) => leaves(catalog[key] as Tree, key)),
    ...leaves((catalog.errors as Tree).code as Tree, "errors.code").filter(([key]) => SCOPED_ERROR_CODE.test(key.slice("errors.code.".length))),
];
const read = (file: string): string => readFileSync(resolve(__dirname, "../../..", file), "utf8");
const at = (catalog: Tree, path: string): string =>
    path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], catalog) as string;

const DOC_ONLY: Record<string, RegExp | undefined> = {
    "docs/README.md": /whatsapp|client's door|door/i,
    "docs/PROJECT_STATUS.md": /whatsapp|client's door|door/i,
};

function found(): Entry[] {
    const out: Entry[] = [];
    for (const [locale, catalog] of [["es-MX", esMX], ["en-US", enUS]] as const)
        for (const [key, text] of scoped(catalog as Tree)) for (const s of negativeSentences(text)) out.push({ where: `${locale}:${key}`, text: s, reason: "" });
    for (const file of DOCS) for (const s of negativeSentences(read(file), DOC_ONLY[file])) out.push({ where: file, text: s, reason: "" });
    return out;
}
const id = (e: { where: string; text: string }) => `${e.where}\u0000${e.text}`;
const allowlist = allowlistFile as Entry[];

describe("what the WhatsApp texts say LiTT sends", () => {
    it("scans something", () => {
        expect(scoped(esMX as Tree).length).toBeGreaterThan(100);
        expect(scoped(enUS as Tree).length).toBeGreaterThan(100);
        expect(DOCS.every((file) => read(file).length > 10_000)).toBe(true);
        // The error codes of the client door are scoped too (client_library_trainee, …).
        expect(scoped(esMX as Tree).some(([key]) => key === "errors.code.client_library_trainee")).toBe(true);
        expect(scoped(enUS as Tree).some(([key]) => key === "errors.code.client_library_trainee")).toBe(true);
        expect(scoped(esMX as Tree).some(([key]) => key === "errors.code.not_found")).toBe(false);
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
            // R1: Spanish verbosity (negation 7+ words from the verb), the new negations, verb stems and nouns.
            "LiTT no le manda, ni a ti ni a nadie de tu despacho, ningún texto al grupo del cliente.",
            "Al grupo del cliente de ese asunto nunca se le hace llegar ninguna de las respuestas que Donna prepara.",
            "Ningún mensaje llega al cliente por WhatsApp.",
            "Nadie recibe nada en el grupo.",
            "LiTT is unable to share anything in the group.",
            "LiTT cannot post to the client's group.",
            "LiTT can't deliver a reply to the client.",
            "Donna never shares the answer with the group.",
            // Regression: a TRUE sentence the first rule missed (negation «no» + noun «mensaje»); it is allowlisted with its reason.
            at(esMX as Tree, "clientAnswer.notSent.no_message"),
        ];
        for (const text of cases) expect(negativeSentences(text), text).toHaveLength(1);
        // And it does not flag a sentence that is not negative.
        expect(negativeSentences("Donna responde en el grupo si un abogado lo activa.")).toEqual([]);
        expect(negativeSentences("Donna answers in the group when a lawyer turns it on.")).toEqual([]);
        expect(negativeSentences("Donna comparte la respuesta en el grupo cuando se activa.")).toEqual([]);
        expect(at(esMX as Tree, "clientAnswer.notSent.no_message")).toBe("la consulta no tiene un mensaje de WhatsApp al que responder.");
        // The regression case is allowlisted (true), not silently skipped.
        expect(allowlist.some((e) => e.where === "es-MX:clientAnswer.notSent.no_message")).toBe(true);
    });

    it("no message says LiTT only reads (a statement without a negation)", () => {
        const only = /\bs[oó]lo\s+lee\b|\bsolo\s+lee\b|\bread-only\b|\bonly\s+reads\b/i;
        const hits = [esMX, enUS].flatMap((catalog) => scoped(catalog as Tree).filter(([, text]) => only.test(text)).map(([key]) => key));
        expect(hits).toEqual([]);
    });

    it("the setup guide names the switch and the request type with the catalog's own labels, and states who, when and what (both languages)", () => {
        // The fixed hand-over phrase is READ from the backend constant (never copied here): the group door writes es-MX.
        const shared = read("backend/src/modules/client-library/client-library.assistant.shared.ts");
        const phrase = /ESCALATION_CLIENT_REPLIES[^=]*=\s*\{[^}]*"es-MX":\s*"([^"]+)"/.exec(shared)?.[1];
        expect(phrase, "ESCALATION_CLIENT_REPLIES es-MX found in the backend").toBeTruthy();
        const spec = [
            {
                name: "es-MX",
                catalog: esMX as Tree,
                conditions: [/autorizad/i, /mencion/i, /responda a un mensaje/i, /aprob/i, /propietario o editor del asunto/i, /administrador del despacho que sea miembro del asunto con ese lugar/i, /excepto las personas en formación/i, /marcados para el cliente/i, /citándolos/i],
                forbidden: [/\bun abogado activa/i],
            },
            {
                name: "en-US",
                catalog: enUS as Tree,
                conditions: [/authorized/i, /mentions/i, /replies to one of her messages/i, /approved/i, /owner or editor of the matter/i, /firm administrator who is a member of the matter with that seat/i, /except people in training/i, /marked for the client/i, /citing them/i],
                forbidden: [/\bif a lawyer turns on/i],
            },
        ];
        for (const { name, catalog, conditions, forbidden } of spec) {
            const guide = at(catalog, "whatsapp.guide.now.body");
            // The labels are READ from the same catalog, so renaming one can never leave the guide stale.
            const labels = [at(catalog, "clientWhatsappSwitch.title"), at(catalog, "clientWhatsappSwitch.label"), at(catalog, "requests.typeSeed.client_query")];
            expect(guide, `${name} switch`).toContain(`«${labels[0]}»`);
            expect(labels[0], name).toBe(labels[1]);
            expect(guide, `${name} request type`).toContain(`«${labels[2]}»`);
            expect(guide, `${name} fixed phrase`).toContain(`«${phrase}»`);
            for (const condition of conditions) expect(guide, `${name} ${condition}`).toMatch(condition);
            for (const pattern of forbidden) expect(guide, `${name} ${pattern}`).not.toMatch(pattern);
        }
        // A label of the other language in a scoped English text is a stale guide too.
        const spanishLabels = [at(esMX as Tree, "clientWhatsappSwitch.title"), at(esMX as Tree, "requests.typeSeed.client_query")];
        const leaked = scoped(enUS as Tree).filter(([, text]) => spanishLabels.some((label) => text.includes(label))).map(([key]) => key);
        expect(leaked).toEqual([]);
    });

    it("the guide says what is read of images and voice notes today, not that it is not processed yet (both languages)", () => {
        // docs/media.md and whatsapp.batch.ts (withMediaLines): saved as documents; read / transcribed only with the firm's own key.
        const es = at(esMX as Tree, "whatsapp.guide.reads.body");
        const en = at(enUS as Tree, "whatsapp.guide.reads.body");
        expect(es).toMatch(/se guardan como documentos/);
        expect(es).toMatch(/llave que el despacho mismo guardó/);
        expect(en).toMatch(/saved as documents/);
        expect(en).toMatch(/key the firm itself saved/);
        // No «not yet» about what ships, in any text of the WhatsApp guide.
        const notYet = /a[uú]n no|todav[ií]a no|pr[oó]ximamente|not (been )?(processed|read|supported) yet|not yet|coming soon/i;
        const guide = (catalog: Tree) => leaves((catalog.whatsapp as Tree).guide as Tree, "whatsapp.guide").filter(([, text]) => notYet.test(text)).map(([key]) => key);
        expect(guide(esMX as Tree)).toEqual([]);
        expect(guide(enUS as Tree)).toEqual([]);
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
        // Also the «read-only door» wording (the client door is not read-only since C6-5), which an earlier version of this guard dropped.
        const stale = [/\bnothing reaches the client yet\b/i, /\bnothing sends them anything\b/i, /read-only (channel|door|number|link)/i];
        const hits = DOCS.flatMap((file) => read(file).split("\n").flatMap((line, i) => (stale.some((p) => p.test(line)) ? [`${file}:${i + 1}`] : [])));
        expect(hits).toEqual([]);
    });
});
