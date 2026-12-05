import { useEffect, useState } from "react";
import {
    TrainingModesUI,
    TrainingNoteUI,
    LIQUID_GLASS_FLAT_CLASS,
} from "@mike/ui";
import { loadMessages, type Messages } from "@litt/i18n";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { useTrainingText } from "@/app/hooks/useTrainingText";

const meta = { title: "Training / Note and modes (es-MX)" };
export default meta;

const APPROACH =
    "Creo que procede la rescisión por incumplimiento de la cláusula quinta, porque el pago venció y no se cobró.";

function Note() {
    const text = useTrainingText();
    return (
        <TrainingNoteUI
            className="w-full max-w-[640px]"
            text={text.note}
            note={{
                chat_id: "chat-1",
                attempt: APPROACH,
                contrast:
                    "Coincide: la rescisión procede.\nNo coincide: la respuesta exige aviso previo.\nFaltó: el plazo de cura.",
                contrast_status: "ready",
                confidence: 3,
                effective_verdict: "parcial",
                right_for_wrong_reason: true,
                foundation: "weak",
                foundation_question:
                    "Tu conclusión coincide, pero basaste la rescisión en el impago; ¿en qué cláusula o hecho del contrato se apoya?",
            }}
        />
    );
}

function Modes({
    nextHintLevel,
    counterpartNextStep,
    modes,
    error,
}: {
    nextHintLevel: 1 | 2 | 3 | null;
    counterpartNextStep: 1 | 2 | 3 | null;
    modes: ("hint" | "counterpart" | "counterpart_close")[];
    error?: boolean;
}) {
    const text = useTrainingText();
    return (
        <div className={`flex w-full max-w-[640px] flex-col gap-3 rounded-2xl p-4 ${LIQUID_GLASS_FLAT_CLASS}`}>
            <TrainingModesUI
                id="story-modes"
                state={{ modes, nextHintLevel, counterpartNextStep }}
                text={text.modes}
                onPick={() => {}}
                error={error ? text.needsQuestion : null}
            />
        </div>
    );
}

function NoteModes() {
    const text = useTrainingText();
    return (
        <div className="flex w-full max-w-[640px] flex-col gap-3">
            <TrainingNoteUI
                text={text.note}
                note={{
                    chat_id: "chat-1",
                    attempt: APPROACH,
                    contrast: null,
                    contrast_status: "skipped",
                    mode: "hint",
                    step: 2,
                }}
            />
            <TrainingNoteUI
                text={text.note}
                note={{
                    chat_id: "chat-1",
                    attempt: APPROACH,
                    contrast:
                        "Sostuviste: la objeción del pago.\nConcediste: el aviso previo.\nFaltó defender: el plazo de cura.",
                    contrast_status: "ready",
                    mode: "counterpart_close",
                    step: 3,
                }}
            />
        </div>
    );
}

const InEsMx = ({ children }: { children: React.ReactNode }) => {
    const [messages, setMessages] = useState<Messages | null>(null);
    useEffect(() => {
        void loadMessages("es-MX").then(setMessages);
    }, []);
    if (!messages) return null;
    return (
        <IntlClientProvider locale="es-MX" messages={messages}>
            {children}
        </IntlClientProvider>
    );
};

/** The note with the verdict and the basis question. */
export const NoteWithVerdictAndQuestion = () => (
    <InEsMx>
        <Note />
    </InEsMx>
);

/** The second hint is next and the first round turn is open. */
export const ModesSecondHint = () => (
    <InEsMx>
        <Modes modes={["hint", "counterpart"]} nextHintLevel={2} counterpartNextStep={1} />
    </InEsMx>
);

/** The three hints used and a round with two turns, ready to close. */
export const ModesHintsUsedRoundOpen = () => (
    <InEsMx>
        <Modes
            modes={["counterpart", "counterpart_close"]}
            nextHintLevel={null}
            counterpartNextStep={3}
        />
    </InEsMx>
);

/** A full round: only closing it is left. */
export const ModesRoundFull = () => (
    <InEsMx>
        <Modes modes={["counterpart_close"]} nextHintLevel={null} counterpartNextStep={null} />
    </InEsMx>
);

/** A mode asked for with nothing written. */
export const ModesQuestionMissing = () => (
    <InEsMx>
        <Modes modes={["hint", "counterpart"]} nextHintLevel={1} counterpartNextStep={1} error />
    </InEsMx>
);

/** A hint's note and a closed round's note. */
export const NotesOfAHintAndAClosedRound = () => (
    <InEsMx>
        <NoteModes />
    </InEsMx>
);
