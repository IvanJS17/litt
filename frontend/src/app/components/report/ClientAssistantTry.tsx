"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientAssistantResult } from "@mike/contracts";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { tryClientAssistant } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";

/** The most characters of a question the server reads (backend QUESTION_MAX_CHARS). The server counts code points, so does the form. */
export const CLIENT_QUESTION_MAX_CHARS = 1500;

/** The text cut to the most code points the server reads (never half of a surrogate pair). */
export function limitQuestion(text: string): string {
  const points = [...text];
  return points.length > CLIENT_QUESTION_MAX_CHARS ? points.slice(0, CLIENT_QUESTION_MAX_CHARS).join("") : text;
}

/**
 * «Probar como cliente» (docs/client-library.md): a lawyer of the retainer matter asks the client's assistant a
 * question and sees what the client would get: the answer with the documents it rests on, or «Se turnaría al
 * abogado» and why, with the fixed phrase the client would receive. Nothing is sent to anyone and no request is created. Shown only to those who may ask (an
 * owner or editor who is not in training); the server decides again on every question.
 */
export function ClientAssistantTry({ projectId }: { projectId: string }) {
  const t = useTranslations("clientAssistant");
  const format = useFormatter();
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [result, setResult] = useState<ClientAssistantResult | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const resultLine = useRef<HTMLParagraphElement>(null);

  // The result replaces what was there while the button is busy, so focus goes to its first line once it is shown
  // (an effect, after the render that holds it).
  useEffect(() => {
    if (result) resultLine.current?.focus();
  }, [result]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void run(question.trim());
  }

  async function run(asked: string) {
    if (!asked || asking) return;
    setAsking(true);
    setFieldError(null);
    setResult(null);
    try {
      setResult(await tryClientAssistant(projectId, asked));
    } catch (error) {
      // A question that is too long is the form's to say; any other failure goes to the notifier, once.
      if (errorCode(error) === "client_question_too_long") setFieldError(t("error.tooLong", { max: CLIENT_QUESTION_MAX_CHARS }));
      else notifyError(error, { action: t("couldNotAsk"), onRetry: () => void run(asked) });
    } finally {
      setAsking(false);
    }
  }

  const reasonText = (answer: Extract<ClientAssistantResult, { kind: "escalated" }>) => {
    if (answer.reason === "no_key")
      return t(answer.key_issue === "donna_model_missing" ? "reason.no_key_model" : answer.key_issue === "donna_key_missing" ? "reason.no_key_key" : "reason.no_key");
    return t(`reason.${answer.reason}`);
  };

  return (
    <section aria-labelledby="client-assistant-title" className={`${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-5`}>
      <div className="min-w-0">
        <h2 id="client-assistant-title" className="font-serif text-lg text-gray-900">
          {t("title")}
        </h2>
        <p className="mt-1 text-sm text-gray-600">{t("subtitle")}</p>
      </div>
      <form onSubmit={submit} className="space-y-3" aria-label={t("title")}>
        <div>
          <FieldLabel htmlFor="client-assistant-question">{t("questionLabel")}</FieldLabel>
          <textarea
            id="client-assistant-question"
            value={question}
            rows={3}
            disabled={asking}
            placeholder={t("questionHint")}
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? "client-assistant-error" : "client-assistant-help"}
            className={`min-h-20 resize-y py-2 ${FORM_CONTROL_GLASS_CLASS}`}
            onChange={(event) => {
              setQuestion(limitQuestion(event.target.value));
              setFieldError(null);
            }}
          />
          <p id="client-assistant-help" className="mt-1 text-xs text-gray-500">
            {t("questionHelp", { max: CLIENT_QUESTION_MAX_CHARS })}
          </p>
        </div>
        {fieldError ? (
          <p id="client-assistant-error" role="alert" className="text-sm text-red-700">
            {fieldError}
          </p>
        ) : null}
        <PillButtonUI type="submit" tone="black" size="sm" disabled={asking || !question.trim()}>
          {asking ? t("asking") : t("ask")}
        </PillButtonUI>
      </form>

      <div aria-live="polite" aria-busy={asking}>
        {asking ? (
          <div className="space-y-2" aria-hidden="true">
            <div className="h-4 w-1/3 animate-pulse rounded bg-app-surface" />
            <div className="h-3 w-2/3 animate-pulse rounded bg-app-surface" />
          </div>
        ) : null}
        {result ? (
          <div className="min-w-0 space-y-2 border-t border-gray-200 pt-3 text-sm text-gray-800">
            <h3 className="text-sm font-medium text-gray-900">{t("resultTitle")}</h3>
            {result.kind === "answered" ? (
              <>
                <p ref={resultLine} tabIndex={-1} className="whitespace-pre-wrap break-words text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                  {result.text}
                </p>
                <div className="space-y-1">
                  <p className="text-xs font-medium text-gray-700">{t("citationsTitle")}</p>
                  <ul className="space-y-1">
                    {result.citations.map((citation) =>
                      "kind" in citation ? (
                        <li key={`answer-${citation.answer_id}`} className="break-words text-xs text-gray-700">
                          {t("citationAnswer", { date: format.dateTime(new Date(citation.approved_at), { dateStyle: "long" }) })}
                        </li>
                      ) : (
                        <li key={`${citation.document_id}-${citation.version_id}`} className="break-words text-xs text-gray-700">
                          {t("citation", { title: citation.title || t("citationUnnamed"), number: citation.version_number ?? "?" })}
                        </li>
                      ),
                    )}
                  </ul>
                </div>
              </>
            ) : (
              <p ref={resultLine} tabIndex={-1} className="break-words text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
                {t("escalated", { reason: reasonText(result) })}
              </p>
            )}
            {result.kind === "escalated" ? <p className="break-words text-gray-900">{t("clientWouldGet", { reply: result.client_reply })}</p> : null}
            {result.urgent ? <p className="text-xs text-gray-600">{t("urgentNote")}</p> : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}
