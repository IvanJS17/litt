import { useEffect, useState } from "react";
import { LIQUID_GLASS_FLAT_CLASS, TrainingBetCardUI, type TrainingBetWorking } from "@mike/ui";
import type { TrainingConfidenceLevel } from "@mike/contracts";
import { loadMessages, type Messages } from "@litt/i18n";
import { IntlClientProvider } from "@/i18n/IntlClientProvider";
import { useTrainingText } from "@/app/hooks/useTrainingText";

const meta = { title: "Training / Stance while LiTT works (es-MX)" };
export default meta;

const POSITION =
    "Casi seguro que procede la rescisión, porque la cláusula quinta lo permite y la renta de octubre no se pagó.";

function Card({ working, written }: { working: TrainingBetWorking; written?: boolean }) {
    const text = useTrainingText();
    const [attempt, setAttempt] = useState(written ? POSITION : "");
    const [confidence, setConfidence] = useState<TrainingConfidenceLevel | null>(written ? 3 : null);
    return (
        <div className={`flex w-full max-w-[640px] flex-col rounded-2xl pb-3.5 ${LIQUID_GLASS_FLAT_CLASS}`}>
            <TrainingBetCardUI
                id={`story-held-${working}`}
                className="mx-3.5 mt-3.5"
                attempt={attempt}
                onAttemptChange={setAttempt}
                confidence={confidence}
                onConfidenceChange={setConfidence}
                working={working}
                onReveal={() => {}}
                text={text.bet}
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

/** The server holds the answer and LiTT is working: the position is still empty. */
export const Working = () => (
    <InEsMx>
        <Card working="preparing" />
    </InEsMx>
);

/** The answer is made and waits for the position, which is written. */
export const AnswerReady = () => (
    <InEsMx>
        <Card working="ready" written />
    </InEsMx>
);

/** The position was saved; the answer is about to show. */
export const Saved = () => (
    <InEsMx>
        <Card working="saved" written />
    </InEsMx>
);
