import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type {
  TrainingConfidenceLevel,
  TrainingTurnMode,
  TrainingVerdictValue,
} from "@mike/contracts";
import {
  TrainingFoundationAnswerUI,
  type TrainingFoundationAnswerText,
} from "./TrainingFoundationAnswerUI";

// LiTT training (docs/training.md): the private note beside a pasante's chat
// turn — what they wrote before asking ("Tu planteamiento"), how sure they
// said they were, how the answer compares ("Contraste con tu planteamiento")
// with the verdict and, when the conclusion matched on a weak basis, one
// optional question about that basis, answered in the note itself
// («Contestar aquí»: never a new turn, never the composer). Rendered by the web chats and
// the Word add-in; the host passes the words. Only the author and their
// current mentor are served the note; this component only draws it. Status is
// carried by text, never by colour alone, and the verdict is a coincidence
// with the AI's answer, never a score.

/** The part of a turn note this component draws. */
export interface TrainingNoteView {
  attempt: string;
  /** Coincide / No coincide / Faltó; null until ready. */
  contrast: string | null;
  /** `skipped`: a turn with nothing to contrast; the contrast block is not drawn. */
  contrast_status: "pending" | "ready" | "failed" | "skipped";
  /** The note's id: the answer to its question is saved for it. */
  id?: string;
  /** The note's author: only they can answer. */
  trainee_user_id?: string;
  chat_id?: string;
  /** When the note was recorded; a round-closing note is judged lost from it. */
  created_at?: string;
  /** The mark the pasante gave their approach, 1 to 4. */
  confidence?: TrainingConfidenceLevel | null;
  /** The verdict that counts (the mentor's, or the contrast's after the basis rule). */
  effective_verdict?: TrainingVerdictValue | null;
  /** Whose verdict it is. */
  verdict_source?: "contrast" | "mentor" | null;
  /** The conclusion matched but the reasoning did not. */
  right_for_wrong_reason?: boolean;
  foundation?: "solid" | "weak" | "wrong" | null;
  /** One optional question about the basis. */
  foundation_question?: string | null;
  /** What the pasante answered to it, written in the note. */
  foundation_answer?: string | null;
  /** «Te faltó»: one short sentence from the same contrast; absent on older notes. */
  missing?: string | null;
  /** «Qué hacer»: one short sentence from the same contrast; absent on older notes. */
  next_step?: string | null;
  /** The level (1 or 2) the pasante had when the turn ran; absent on older notes. */
  level?: 1 | 2 | null;
  /** A hint or a turn of a round with the counterparty's lawyer (card 6); absent on plain turns. */
  mode?: TrainingTurnMode | null;
  /** The rung of the hint, or the turn of the round. */
  step?: 1 | 2 | 3 | null;
}

/** The words of the note, in the host's language. */
export interface TrainingNoteText {
  /** The accessible name of the note. */
  region: string;
  attemptHeading: string;
  contrastHeading: string;
  contrastPending: string;
  contrastFailed: string;
  /** A hint or counterpart turn left pending (aborted before its answer): not a contrast. */
  notDelivered: string;
  /** The heading of the contrast of a closed round with the counterparty's lawyer. */
  closeHeading: string;
  /** What a hint or counterpart turn was, e.g. "Hint 2 of 3". */
  mode: {
    hint: (step: number) => string;
    counterpart: (step: number) => string;
    counterpart_close: string;
  };
  privacy: string;
  /** "Your mark: {level}" */
  confidence: (level: string) => string;
  /** The label of each thermometer level. */
  confidenceLevels: Record<TrainingConfidenceLevel, string>;
  /** "Match with the answer, according to the AI contrast" */
  verdictHeading: string;
  /** The same heading when the verdict is the mentor's, not the AI contrast's. */
  verdictHeadingByMentor: string;
  verdicts: Record<TrainingVerdictValue, string>;
  /** Said besides a verdict the mentor wrote. */
  rightForWrongReason: string;
  /** "Basis: {basis}" */
  foundation: (basis: string) => string;
  foundations: Record<"solid" | "weak" | "wrong", string>;
  /** One fixed line under «Basis: …» for a basis that is not solid. */
  foundationWhy: Record<"weak" | "wrong", string>;
  questionHeading: string;
  /** Under the question: it is not a new query, who reads the answer, and that it is optional. */
  questionExplain: string;
  answer: TrainingFoundationAnswerText;
}

/**
 * How long a contrast may stay `pending` before it counts as lost: the same
 * 10 minutes as CONTRAST_STALE_MS in backend/src/lib/trainingNotes.ts, where the
 * server reports a stale pending note as failed.
 */
export const TRAINING_NOTE_STALE_MS = 10 * 60 * 1000;

/**
 * A hint or counterpart note still `pending` once its turn is over (see
 * useTrainingTurnNotes, which waits for the answer's note to settle first), or
 * a round-closing note still `pending` after the server's stale time: its
 * turn was aborted before delivering.
 */
export function isUndeliveredModeNote(
  note: Pick<TrainingNoteView, "mode" | "contrast_status"> & { created_at?: string },
  now: number = Date.now(),
): boolean {
  if (note.contrast_status !== "pending") return false;
  if (note.mode === "hint" || note.mode === "counterpart") return true;
  return note.mode === "counterpart_close" && now - Date.parse(note.created_at ?? "") >= TRAINING_NOTE_STALE_MS;
}

export function TrainingNoteUI({
  note,
  text,
  onAnswer,
  className,
}: {
  note: TrainingNoteView;
  text: TrainingNoteText;
  /**
   * Saves the answer to the question, for the note. Only the host of the
   * note's author passes it; without it the answer is only read.
   */
  onAnswer?: (noteId: string, answer: string) => Promise<void>;
  className?: string;
}) {
  const ready = note.contrast_status === "ready" && !!note.contrast;
  const verdict = note.effective_verdict ?? null;
  const question = note.foundation_question?.trim() || null;
  const foundation = note.foundation ?? null;
  const closed = note.mode === "counterpart_close";
  // The fixed «why» line under the basis. It already says the conclusion matched
  // and the basis did not, so the older «right for the wrong reason» sentence is
  // drawn only when this line is not (no question to point at).
  const why =
    foundation && foundation !== "solid" && question && (verdict === "coincide" || note.right_for_wrong_reason)
      ? text.foundationWhy[foundation]
      : null;
  // A hint or counterpart turn is recorded pending and settles as skipped once
  // its answer is delivered; one still pending was aborted. It has no contrast
  // to wait for or to fail. A round's closing contrast that stays pending past
  // the server's stale time was aborted too.
  const undelivered = isUndeliveredModeNote(note);
  const modeLabel =
    note.mode === "hint" || note.mode === "counterpart"
      ? text.mode[note.mode](note.step ?? 1)
      : closed
        ? text.mode.counterpart_close
        : null;
  return (
    <section
      aria-label={text.region}
      className={twMerge(
        clsx(
          "flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background/70 px-4 py-3 text-left",
          className,
        ),
      )}
    >
      <div className="min-w-0">
        <h4 className="text-xs font-medium text-muted-foreground">{text.attemptHeading}</h4>
        <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
          {note.attempt}
        </p>
        {note.confidence ? (
          <p className="mt-1 break-words text-xs text-muted-foreground">
            {text.confidence(text.confidenceLevels[note.confidence])}
          </p>
        ) : null}
        {modeLabel ? (
          <p className="mt-1 break-words text-xs font-medium text-foreground">{modeLabel}</p>
        ) : null}
      </div>
      {undelivered ? (
        <p className="min-w-0 break-words border-t border-border pt-3 text-sm text-muted-foreground">
          {text.notDelivered}
        </p>
      ) : note.contrast_status !== "skipped" ? (
        <div className="min-w-0 border-t border-border pt-3">
          <h4 className="text-xs font-medium text-muted-foreground">{closed ? text.closeHeading : text.contrastHeading}</h4>
          {ready ? (
            <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
              {note.contrast}
            </p>
          ) : note.contrast_status === "pending" ? (
            <p role="status" className="mt-1 text-sm text-muted-foreground">
              {text.contrastPending}
            </p>
          ) : (
            <p className="mt-1 text-sm text-foreground">{text.contrastFailed}</p>
          )}
          {ready && verdict ? (
            <div className="mt-2 min-w-0 text-sm text-foreground">
              <p className="break-words">
                <span className="text-xs font-medium text-muted-foreground">
                  {note.verdict_source === "mentor"
                    ? text.verdictHeadingByMentor
                    : text.verdictHeading}
                </span>{" "}
                <strong className="font-semibold">{text.verdicts[verdict]}</strong>
              </p>
              {foundation ? (
                <p className="mt-0.5 break-words text-xs text-muted-foreground">
                  {text.foundation(text.foundations[foundation])}
                </p>
              ) : null}
              {why ? <p className="mt-1 break-words text-sm text-foreground">{why}</p> : null}
              {note.right_for_wrong_reason && !why ? (
                <p className="mt-1 break-words text-sm text-foreground">
                  {text.rightForWrongReason}
                </p>
              ) : null}
            </div>
          ) : null}
          {ready && question ? (
            <div className="mt-3 min-w-0 rounded-md bg-interactive-soft px-3 py-2">
              <h5 className="text-xs font-medium text-muted-foreground">{text.questionHeading}</h5>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
                {question}
              </p>
              <p className="mt-1 break-words text-xs text-muted-foreground">
                {text.questionExplain}
              </p>
              {note.id ? (
                <TrainingFoundationAnswerUI
                  noteId={note.id}
                  saved={note.foundation_answer ?? null}
                  text={text.answer}
                  onAnswer={onAnswer}
                  className="mt-2"
                />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">{text.privacy}</p>
    </section>
  );
}
