"use client";

import { useEffect, useRef, useState } from "react";
import { useFormatter, useTranslations } from "next-intl";
import { PillButtonUI } from "@mike/ui";
import type { ClientRequestAnswer, ClientRequestAnswers } from "@mike/contracts";
import { TABLE_CHECKBOX_CLASS } from "@/app/components/shared/TablePrimitive";
import { FieldLabel, FORM_CONTROL_GLASS_CLASS } from "@/app/components/ui/form-field";
import { LIQUID_SUBTLE_PANEL_SURFACE_CLASS } from "@/app/components/ui/liquid-surface";
import { approveClientAnswer, getClientRequestAnswers, resendClientAnswer, saveClientAnswerDraft } from "@/app/lib/mikeApi";
import { errorCode, notifyError } from "@/app/lib/userFacingError";

/** The most characters of an answer the server accepts (backend CLIENT_ANSWER_MAX_CHARS): what one reply to the group holds. Counted in code points. */
export const CLIENT_ANSWER_MAX_CHARS = 1800;

/** The text cut to the most code points the server accepts (never half of a surrogate pair). */
export function limitAnswer(text: string): string {
  const points = [...text];
  return points.length > CLIENT_ANSWER_MAX_CHARS ? points.slice(0, CLIENT_ANSWER_MAX_CHARS).join("") : text;
}

type State =
  | { status: "loading" }
  /** A person in training: the server refuses and nothing of this is shown. */
  | { status: "hidden" }
  | { status: "failed" }
  | { status: "ready"; value: ClientRequestAnswers };

/**
 * «Respuesta para el cliente» (docs/client-library.md, «The lawyer's answer»): inside a question of the client, the lawyer writes
 * the answer, saves it as a draft (nothing goes anywhere), and APPROVES it: only then is it queued for the client's WhatsApp group,
 * exactly as written. The lawyer may also keep it as an answer for the client that Donna can cite (default: no). After approval the
 * card says what became of it: sent, waiting, not sent and why (with a way to send it again), or that the question has no WhatsApp
 * message to answer. Shown only to those who may write (an owner or editor who is not in training); the server decides again on
 * every call, and asks the second factor when approving.
 */
export function ClientAnswerCard({ projectId, requestId, canAnswer }: { projectId: string; requestId: string; canAnswer: boolean }) {
  const t = useTranslations("clientAnswer");
  const format = useFormatter();
  const [state, setState] = useState<State>({ status: "loading" });
  const [text, setText] = useState("");
  const [asPiece, setAsPiece] = useState(false);
  const [busy, setBusy] = useState<null | "save" | "approve" | string>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [reloads, setReloads] = useState(0);
  const approvedHeading = useRef<HTMLHeadingElement>(null);
  const [focusRequest, setFocusRequest] = useState(0);
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  });

  useEffect(() => {
    if (!canAnswer) return;
    let current = true;
    getClientRequestAnswers(projectId, requestId).then(
      (value) => {
        if (!current) return;
        setState(value.can_write ? { status: "ready", value } : { status: "hidden" });
        setText(value.draft?.body ?? "");
      },
      (error) => current && setState(errorCode(error) === "client_library_trainee" ? { status: "hidden" } : { status: "failed" }),
    );
    return () => {
      current = false;
    };
  }, [projectId, requestId, canAnswer, reloads]);

  // The approved list takes focus once an approval lands: the form's own button leaves with it.
  useEffect(() => {
    if (focusRequest) approvedHeading.current?.focus();
  }, [focusRequest]);

  if (!canAnswer || state.status === "hidden") return null;
  const panel = `${LIQUID_SUBTLE_PANEL_SURFACE_CLASS} space-y-3 p-4`;
  if (state.status === "loading")
    return (
      <section className={panel} aria-busy="true" aria-label={t("loading")}>
        <div className="space-y-2" aria-hidden="true">
          <div className="h-4 w-1/3 animate-pulse rounded bg-app-surface" />
          <div className="h-16 w-full animate-pulse rounded bg-app-surface" />
        </div>
      </section>
    );
  if (state.status === "failed")
    return (
      <section className={panel} role="alert">
        <p className="text-sm text-red-700">{t("couldNotLoad")}</p>
        <PillButtonUI type="button" tone="white" size="sm" onClick={() => setReloads((count) => count + 1)}>
          {t("retry")}
        </PillButtonUI>
      </section>
    );

  const { value } = state;
  const empty = text.trim() === "";
  const dirty = text !== (value.draft?.body ?? "");

  async function run<T>(kind: string, action: () => Promise<T>, failed: string, retry: () => void): Promise<T | null> {
    setBusy(kind);
    setNotice(null);
    try {
      return await action();
    } catch (error) {
      if (errorCode(error) === "client_answer_already_approved") {
        // Approved by someone else while this was open: what is frozen cannot change, so the card shows how it stands.
        setNotice(tRef.current("changedMeanwhile"));
        setReloads((count) => count + 1);
      } else notifyError(error, { action: failed, onRetry: retry });
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function saveDraft() {
    const view = await run("save", () => saveClientAnswerDraft(projectId, requestId, text), t("couldNotSave"), () => void saveDraft());
    if (!view) return;
    setState({ status: "ready", value: view });
    setNotice(t("draftSaved"));
  }

  async function approve() {
    const view = await run(
      "approve",
      async () => {
        // The answer to approve must exist: without an open draft the text is saved as one first, then that very text is approved.
        const draft = value.draft ?? (await saveClientAnswerDraft(projectId, requestId, text)).draft;
        if (!draft) throw new Error("The draft was not kept");
        return approveClientAnswer(projectId, requestId, draft.id, { body: text, save_as_piece: asPiece });
      },
      t("couldNotApprove"),
      () => void approve(),
    );
    if (!view) return;
    setState({ status: "ready", value: view });
    setText("");
    setAsPiece(false);
    setFocusRequest((count) => count + 1);
  }

  async function resend(answer: ClientRequestAnswer) {
    const view = await run(answer.id, () => resendClientAnswer(projectId, requestId, answer.id), t("couldNotSend"), () => void resend(answer));
    if (view) setState({ status: "ready", value: view });
  }

  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short" });
  const deliveryText = (answer: ClientRequestAnswer) => {
    const d = answer.delivery;
    if (d.state === "sent") return t("delivery.sent", { date: when(d.at) });
    if (d.state === "not_sent") return t("delivery.not_sent", { reason: t(`notSent.${d.reason}`) });
    return t(`delivery.${d.state}`);
  };

  return (
    <section aria-labelledby={`client-answer-${requestId}`} className={panel} data-testid="client-answer-card">
      <div className="min-w-0">
        <h3 id={`client-answer-${requestId}`} className="text-sm font-medium text-gray-900">
          {t("title")}
        </h3>
        <p className="mt-1 text-sm text-gray-600">{t("intro")}</p>
      </div>
      <div>
        <FieldLabel htmlFor={`client-answer-text-${requestId}`}>{t("label")}</FieldLabel>
        <textarea
          id={`client-answer-text-${requestId}`}
          value={text}
          rows={5}
          disabled={busy !== null}
          aria-describedby={`client-answer-help-${requestId}`}
          className={`min-h-28 resize-y py-2 ${FORM_CONTROL_GLASS_CLASS}`}
          onChange={(event) => {
            setText(limitAnswer(event.target.value));
            setNotice(null);
          }}
        />
        <p id={`client-answer-help-${requestId}`} className="mt-1 text-xs text-gray-500">
          {t("help", { max: CLIENT_ANSWER_MAX_CHARS })}
        </p>
      </div>
      <label className="flex min-w-0 items-start gap-3 text-sm text-gray-900">
        <input type="checkbox" checked={asPiece} disabled={busy !== null} className={`${TABLE_CHECKBOX_CLASS} mt-0.5`} onChange={(event) => setAsPiece(event.target.checked)} />
        <span className="min-w-0">
          <span className="block break-words">{t("saveAsPiece")}</span>
          <span className="block break-words text-xs text-gray-500">{t("saveAsPieceHelp")}</span>
        </span>
      </label>
      <p className="break-words text-sm text-gray-700" data-testid="client-answer-confirmation">
        {value.will_send ? t("approveNote") : t("noWhatsapp")}
      </p>
      {notice ? (
        <p role="status" className="text-sm text-gray-900">
          {notice}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <PillButtonUI type="button" tone="white" size="sm" className="pointer-coarse:min-h-11" disabled={busy !== null || empty || !dirty} aria-busy={busy === "save"} onClick={() => void saveDraft()}>
          {busy === "save" ? t("saving") : t("saveDraft")}
        </PillButtonUI>
        <PillButtonUI type="button" tone="black" size="sm" className="pointer-coarse:min-h-11" disabled={busy !== null || empty} aria-busy={busy === "approve"} onClick={() => void approve()}>
          {busy === "approve" ? t("approving") : t("approve")}
        </PillButtonUI>
      </div>

      {value.answers.length > 0 ? (
        <div className="space-y-3 border-t border-gray-200 pt-3">
          <h4 ref={approvedHeading} tabIndex={-1} className="text-sm font-medium text-gray-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus">
            {t("approvedTitle")}
          </h4>
          <ul className="space-y-4">
            {value.answers.map((answer) => (
              <li key={answer.id} className="min-w-0 space-y-1 text-sm text-gray-800" data-testid="client-answer-approved">
                <p className="whitespace-pre-wrap break-words text-gray-900">{answer.body}</p>
                <p className="break-words text-xs text-gray-500">
                  {t("approvedBy", { name: answer.approved_by_name ?? t("unknownPerson"), date: when(answer.approved_at) })}
                </p>
                <p className="break-words text-xs text-gray-700" data-testid="client-answer-delivery">
                  {deliveryText(answer)}
                </p>
                {answer.as_piece ? <p className="break-words text-xs text-gray-700">{answer.piece_removed ? t("pieceRemoved") : t("savedAsPiece")}</p> : null}
                {answer.delivery.state === "not_sent" ? (
                  <PillButtonUI type="button" tone="white" size="sm" className="pointer-coarse:min-h-11" disabled={busy !== null} aria-busy={busy === answer.id} onClick={() => void resend(answer)}>
                    {busy === answer.id ? t("sendingAgain") : t("sendAgain")}
                  </PillButtonUI>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
