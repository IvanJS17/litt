"use client";

import { useRef, useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { askClientDonna } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";
import { clientAccessEnd, type OnClientAccessEnd } from "./clientSessionEnd";

/** The most characters of a question the server reads (backend QUESTION_MAX_CHARS). The server counts code points, so does the form. */
export const CLIENT_PORTAL_QUESTION_MAX_CHARS = 1500;

const limit = (text: string) => {
    const points = [...text];
    return points.length > CLIENT_PORTAL_QUESTION_MAX_CHARS ? points.slice(0, CLIENT_PORTAL_QUESTION_MAX_CHARS).join("") : text;
};

/**
 * The box where a client asks Donna (docs/client-accounts.md, C7-5), with the short notice of what she answers from. Each send carries its
 * own id (a UUID made here): a retry of the SAME text after a failed request carries the same one, so the lawyers never get two requests
 * for one question; a changed text, or a question that went through, gets a new one.
 */
export function ClientPortalAsk({ onAsked, onAccessEnd }: { onAsked: () => void; onAccessEnd: OnClientAccessEnd }) {
    const t = useTranslations("clientAccess.portal.ask");
    const locale = useLocale();
    const [question, setQuestion] = useState("");
    const [asking, setAsking] = useState(false);
    const [fieldError, setFieldError] = useState<string | null>(null);
    const send = useRef<{ text: string; id: string } | null>(null);

    function submit(event: FormEvent) {
        event.preventDefault();
        void run(question.trim());
    }

    async function run(asked: string) {
        if (!asked || asking) return;
        setAsking(true);
        setFieldError(null);
        if (send.current?.text !== asked) send.current = { text: asked, id: crypto.randomUUID() };
        try {
            await askClientDonna({ question: asked, clientMessageId: send.current.id, locale });
            send.current = null;
            setQuestion("");
            onAsked();
        } catch (error) {
            const end = clientAccessEnd(error);
            if (end) onAccessEnd(end);
            else if (errorCode(error) === "client_question_too_long") setFieldError(t("tooLong", { max: CLIENT_PORTAL_QUESTION_MAX_CHARS }));
            else notifyError(error, { action: t("couldNotAsk"), onRetry: () => void run(asked) });
        } finally {
            setAsking(false);
        }
    }

    return (
        <section aria-labelledby="client-portal-ask-title" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
            <h2 id="client-portal-ask-title" className="font-serif text-xl font-medium text-gray-950">
                {t("title")}
            </h2>
            <p className="text-sm leading-relaxed text-gray-600">{t("notice")}</p>
            <form onSubmit={submit} className="space-y-3" aria-busy={asking}>
                <div>
                    <FieldLabel htmlFor="client-portal-question">{t("label")}</FieldLabel>
                    <textarea
                        id="client-portal-question"
                        value={question}
                        rows={4}
                        disabled={asking}
                        aria-invalid={fieldError ? true : undefined}
                        aria-describedby={fieldError ? "client-portal-question-error" : "client-portal-question-help"}
                        className={`min-h-24 resize-y py-2 ${FORM_CONTROL_GLASS_CLASS}`}
                        onChange={(event) => {
                            setQuestion(limit(event.target.value));
                            setFieldError(null);
                        }}
                    />
                    <p id="client-portal-question-help" className="mt-1 text-xs text-gray-500">
                        {t("help", { max: CLIENT_PORTAL_QUESTION_MAX_CHARS })}
                    </p>
                </div>
                {fieldError ? (
                    <p id="client-portal-question-error" role="alert" className="text-sm text-red-700">
                        {fieldError}
                    </p>
                ) : null}
                <PillButtonUI type="submit" tone="black" size="normal" disabled={asking || !question.trim()}>
                    {asking ? t("asking") : t("submit")}
                </PillButtonUI>
            </form>
        </section>
    );
}
