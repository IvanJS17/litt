// The fixed rule that proposes whether a pasante's message is a criterion
// question or a verification task (docs/training.md). The server keeps its own
// copy (backend/src/lib/trainingTurn/kind.ts); packages/training-kind/cases.json
// keeps the two honest. Framework-free: the composer calls it while typing.

export type TrainingMessageKind = "criterion" | "verification";

/** What the rule saw: list words that matched and a count, never free text of the message. */
export type TrainingKindSignals = {
    files: number;
    verbs: string[];
    objects: string[];
    judgment: string[];
};

export type TrainingKindProposal = { kind: TrainingMessageKind; signals: TrainingKindSignals };

/** The fixed lists, already normalised (lower case, no accents), per locale. */
export const TRAINING_KIND_LISTS: Record<"es-MX" | "en-US", { verbs: string[]; objects: string[]; judgment: string[] }> = {
    "es-MX": {
        verbs: ["revisa", "revisar", "verifica", "verificar", "compara", "comparar", "coteja", "cotejar", "checa", "checar", "corrige", "corregir", "valida", "validar", "confirma que", "busca errores", "detecta"],
        objects: ["ortografia", "errata", "erratas", "faltas", "rfc", "curp", "referencias", "referencias cruzadas", "remisiones", "transcripcion", "numeracion", "folio", "folios", "fechas", "montos", "cifras", "nombres", "coincidan", "coinciden", "cuadren", "formato", "consistencia"],
        judgment: ["puedo", "procede", "conviene", "es valido", "es legal", "que pasa si", "debo", "como argumento", "riesgo", "estrategia", "opinion", "nulo", "nulidad", "prescribe", "mejor via"],
    },
    "en-US": {
        verbs: ["review", "check", "verify", "compare", "cross-check", "proofread", "validate", "confirm that", "find errors", "spot"],
        objects: ["spelling", "typo", "typos", "rfc", "curp", "references", "cross-references", "transcription", "numbering", "dates", "amounts", "figures", "names", "match", "matches", "format", "consistency"],
        judgment: ["can i", "should", "is it valid", "is it legal", "what happens if", "how do i argue", "risk", "strategy", "opinion", "void", "best way"],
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
    const verbs = found(haystack, lists.verbs);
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
        return word;
    });
}
