// The fixed rule that proposes whether a pasante's message is a criterion
// question or a verification task (docs/training.md). The server keeps its own
// copy (backend/src/lib/trainingTurn/kind.ts); packages/training-kind/cases.json
// keeps the two honest. Framework-free: the composer calls it while typing.

/**
 * `consultation` is a question about the table of a tabular review that asks
 * for no judgment: the pasante owes no position, and LiTT is asked for no
 * findings (docs/training.md, "Tabular review").
 */
export type TrainingMessageKind = "criterion" | "verification" | "consultation";

/** What the rule saw: list words that matched and a count, never free text of the message. */
export type TrainingKindSignals = {
    files: number;
    verbs: string[];
    objects: string[];
    judgment: string[];
};

export type TrainingKindProposal = { kind: TrainingMessageKind; signals: TrainingKindSignals };

/** The fixed lists, already normalised (lower case, no accents), per locale. */
export const TRAINING_KIND_LISTS: Record<"es-MX" | "en-US", { verbs: string[]; objects: string[]; judgment: string[]; tabularJudgment: string[]; lookup: string[]; /** Pronouns that close a verb: «revísalo». */ enclitics: string[] }> = {
    "es-MX": {
        verbs: ["revisa", "revisar", "verifica", "verificar", "compara", "comparar", "coteja", "cotejar", "checa", "checar", "corrige", "corregir", "valida", "validar", "confirma que", "busca errores", "detecta"],
        objects: ["ortografia", "errata", "erratas", "faltas", "rfc", "curp", "referencias", "referencias cruzadas", "remisiones", "transcripcion", "numeracion", "folio", "folios", "fechas", "montos", "cifras", "nombres", "coincidan", "coinciden", "cuadren", "formato", "consistencia"],
        judgment: ["puedo", "procede", "conviene", "es valido", "es legal", "que pasa si", "debo", "como argumento", "riesgo", "estrategia", "opinion", "nulo", "nulidad", "prescribe", "mejor via", "mejor manera", "mejor camino", "via mas rapida", "probabilidad", "probabilidades"],
        tabularJudgment: ["riesgo", "riesgos", "riesgoso", "riesgosa", "conviene", "convendria", "recomiendas", "recomendarias", "recomiendan", "recomendacion", "recomendable", "procede", "procederia", "deberiamos", "debo", "que harias", "que haria", "opinion", "mejor opcion", "te parece", "vale la pena", "estrategia"],
        lookup: ["cual es", "cuales son", "cuando", "quien", "quienes", "cuanto", "cuanta", "cuantos", "cuantas", "donde", "lista", "enlista", "extrae", "extraer", "dime"],
        enclitics: ["lo", "la", "los", "las", "le", "les"],
    },
    "en-US": {
        verbs: ["review", "check", "verify", "compare", "cross-check", "proofread", "validate", "confirm that", "find errors", "spot"],
        objects: ["spelling", "typo", "typos", "rfc", "curp", "references", "cross-references", "transcription", "numbering", "dates", "amounts", "figures", "names", "match", "matches", "format", "consistency"],
        judgment: ["can i", "should", "is it valid", "is it legal", "what happens if", "how do i argue", "risk", "strategy", "opinion", "void", "best way", "best path", "best route", "fastest way", "fastest route", "probability", "probabilities"],
        tabularJudgment: ["risk", "risks", "risky", "should we", "should i", "recommend", "recommendation", "advisable", "what would you do", "opinion", "best option", "worth it", "strategy", "do you think"],
        lookup: ["what is", "what are", "when", "who", "how much", "how many", "where", "list", "extract", "tell me"],
        enclitics: [],
    },
};

/** Lower case, no accents, every run of non-letters and non-digits as one space, padded: " revisa las faltas ". */
function normalize(text: string): string {
    const plain = text.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");
    return ` ${plain.replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
}

/** Entries are matched as whole words or phrases: "cross-check" is read as "cross check". */
function found(haystack: string, list: readonly string[]): string[] {
    return list.filter((entry) => haystack.includes(` ${entry.replace(/[^\p{L}\p{N}]+/gu, " ")} `));
}

/**
 * The review verbs, also when a pronoun closes them: «revísalo», «corrígelas»,
 * «cotéjalo». A rule, not a list: a one-word verb of the list followed by one
 * of the locale's `enclitics`, as a whole word (accents are already gone, so
 * «corrígelo» is «corrige» + «lo»). Linear: one `includes` per verb and pronoun.
 */
function foundVerbs(haystack: string, verbs: readonly string[], enclitics: readonly string[]): string[] {
    return verbs.filter((verb) => {
        const phrase = verb.replace(/[^\p{L}\p{N}]+/gu, " ");
        if (haystack.includes(` ${phrase} `)) return true;
        return !phrase.includes(" ") && enclitics.some((pronoun) => haystack.includes(` ${phrase}${pronoun} `));
    });
}

/**
 * Proposes the kind of a pasante's message with fixed rules and no model call
 * (docs/training.md, "Verification tasks"). Verification needs no cue of
 * judgment and either a verb with an object, or a verb with two documents or
 * more; anything else is a criterion question. When in doubt, criterion.
 * `fileCount` is the documents of the message (in Word the open document counts as one).
 */
export function proposeMessageKind(args: { text: string; fileCount: number; locale: string }): TrainingKindProposal {
    const lists = TRAINING_KIND_LISTS[args.locale.toLowerCase().startsWith("en") ? "en-US" : "es-MX"];
    const haystack = normalize(args.text);
    const files = Number.isFinite(args.fileCount) ? Math.max(0, Math.floor(args.fileCount)) : 0;
    const verbs = foundVerbs(haystack, lists.verbs, lists.enclitics);
    const objects = found(haystack, lists.objects);
    const judgment = found(haystack, lists.judgment);
    const verification =
        judgment.length === 0 && verbs.length >= 1 && (objects.length >= 1 || files >= 2);
    return { kind: verification ? "verification" : "criterion", signals: { files, verbs, objects, judgment } };
}

const foldWord = (word: string): string => word.toLowerCase().normalize("NFD").replace(/\p{M}+/gu, "");

/**
 * The signal words as the person wrote them (lower case, accents kept), for
 * display: each normalised list entry is looked up as whole words in the
 * message, with the same normalisation as the rule. An entry that is not found
 * (it never came from this text) stays as it is.
 */
export function originalSignalWords(text: string, words: readonly string[]): string[] {
    const tokens = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].map((m) => ({
        start: m.index ?? 0,
        end: (m.index ?? 0) + m[0].length,
        plain: foldWord(m[0]),
    }));
    return words.map((word) => {
        const parts = word.split(/[^\p{L}\p{N}]+/u).filter(Boolean);
        if (parts.length === 0) return word;
        for (let i = 0; i + parts.length <= tokens.length; i += 1) {
            const first = tokens[i];
            const last = tokens[i + parts.length - 1];
            if (first && last && parts.every((part, j) => tokens[i + j]?.plain === part)) {
                return text.slice(first.start, last.end).toLowerCase();
            }
        }
        // «revísalo» shows as written for the verb «revisa»: the verb with a pronoun closing it.
        if (parts.length === 1) {
            const closed = tokens.find((token) => TRAINING_KIND_LISTS["es-MX"].enclitics.some((pronoun) => token.plain === `${parts[0]}${pronoun}`));
            if (closed) return text.slice(closed.start, closed.end).toLowerCase();
        }
        return word;
    });
}

/**
 * What a tabular review's chat proposes (docs/training.md, "Tabular review"):
 * a consultation by default, a criterion question only when the message asks
 * for judgment (a word of the `tabularJudgment` list). The table is the AI's
 * work, so a question about it needs no position of its own; asking what to do
 * about it does. Fixed rules, no model call; when the words are not there it
 * is a consultation, because a wrong consultation costs one question's worth
 * of position and the pasante can switch it with one click.
 */
export function proposeTabularKind(args: { text: string; fileCount: number; locale: string }): TrainingKindProposal {
    const lists = TRAINING_KIND_LISTS[args.locale.toLowerCase().startsWith("en") ? "en-US" : "es-MX"];
    const haystack = normalize(args.text);
    const files = Number.isFinite(args.fileCount) ? Math.max(0, Math.floor(args.fileCount)) : 0;
    const judgment = found(haystack, lists.tabularJudgment);
    return {
        kind: judgment.length > 0 ? "criterion" : "consultation",
        signals: { files, verbs: [], objects: [], judgment },
    };
}

/**
 * What the assistant (general and matter chat) proposes (docs/training.md,
 * "Look-up questions in the assistant"): a question that only looks a fact up
 * («¿Cuál es la renta mensual?», «¿Cuándo vence el contrato?») is a
 * consultation and owes no position, because looking a fact up does not form
 * judgment. It needs a look-up word (`lookup`), no judgment word (either of
 * the two lists) and no review verb; a review task (`proposeMessageKind`) wins
 * over it, and anything else stays a criterion question, the assistant's
 * default. When in doubt, criterion. The signals are list words and a count.
 */
export function proposeAssistantKind(args: { text: string; fileCount: number; locale: string }): TrainingKindProposal {
    const base = proposeMessageKind(args);
    if (base.kind === "verification") return base;
    const lists = TRAINING_KIND_LISTS[args.locale.toLowerCase().startsWith("en") ? "en-US" : "es-MX"];
    const haystack = normalize(args.text);
    const judgment = [...new Set([...found(haystack, lists.judgment), ...found(haystack, lists.tabularJudgment)])];
    const lookup = found(haystack, lists.lookup);
    if (lookup.length > 0 && judgment.length === 0 && base.signals.verbs.length === 0) {
        return { kind: "consultation", signals: { files: base.signals.files, verbs: [], objects: [], judgment: [] } };
    }
    return { kind: "criterion", signals: { ...base.signals, judgment } };
}
