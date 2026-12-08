"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { clsx } from "clsx";
import { Check, Eye, Lightbulb, ListChecks, Lock } from "lucide-react";
import { twMerge } from "tailwind-merge";
import type { TrainingConfidenceLevel } from "@mike/contracts";
import { useRevealInScroll } from "./revealInScroll";
import {
  isTrainingAttemptReady,
  TRAINING_ATTEMPT_MIN_CHARS,
  trainingAttemptOwnLength,
} from "./trainingAttempt";

const TRAINING_CONFIDENCE_LEVELS: readonly TrainingConfidenceLevel[] = [1, 2, 3, 4];

// LiTT training (docs/training.md, «Tu postura»): the one card where a pasante
// states their position before the answer. It replaces the block of fields
// the composer used to carry (the approach, the thermometer, the hint and the
// round). One decision per step: write what you think and why. How sure you are
// is the way the sentence begins («Creo que…», «Sin duda,»): the four starters
// are the thermometer's four levels, so there is no separate mark to give. A
// bar, with no number, says how complete the position is and a line says what
// is missing; «Ver la respuesta» never fails in silence (it stays an enabled button
// that looks unavailable and says what is missing when pressed: a disabled one
// cannot be pressed to be told why). The hint is inside the
// card, in a line of its own. Rendered by the web composers and the Word
// add-in; the host passes the words and keeps the stance and the sending.
//
// Accessibility: the starters are a native radio group (arrow keys, a name, a
// check mark besides the fill), the position field has a visible label, the
// bar is a `progressbar` whose value text is the guiding sentence, and the
// refusal is a `role="alert"` that names what is missing. Status is carried by
// words and icons, never by colour alone.

/** The words of the card, in the host's language. */
export interface TrainingBetText {
  /** «Antes de ver la respuesta: ¿tú qué dirías?» */
  title: string;
  /** The title when the person chose to state a position at level 2. */
  titleVoluntary: string;
  /** Why they are asked and what they will get. */
  why: string;
  /** The same, for a chat kept on this device: there is no comparison and the mentor does not see it. */
  whyLocal: string;
  /** The label of the position field. */
  label: string;
  placeholder: string;
  /** «Ver la respuesta» */
  reveal: string;
  /** The name of the group of starters. */
  hedgeGroup: string;
  /** The four starters, with their ending dots: «Ni idea, pero…». */
  hedges: Record<TrainingConfidenceLevel, string>;
  /** The accessible name of the bar. */
  progress: string;
  /** What guides the person, from empty (0) to ready (4). */
  meter: Record<0 | 1 | 2 | 3 | 4, string>;
  /** A refusal to send for a position that is too short. */
  holdText: string;
  /** A refusal to send for a missing starter. */
  holdHedge: string;
  /** A refusal to give a hint before the position is written. */
  holdHint: string;
  /** Level 1: the line that offers the hint. */
  hintOffer: string;
  /** Level 2 (and the button's name after the first): «Pedir una pista». */
  hintAsk: string;
  /** «Ver pista {n} de 3» */
  hintShow: (n: number) => string;
  /** After a hint was given. */
  hintMore: string;
  hintsUsed: string;
  /** «Pista {n} de 3», over a hint shown in the card. */
  hintGiven: (n: number) => string;
  /** While the hint is being prepared. */
  hintWorking: string;
  /** The hint could not be prepared; none was used. Said calmly, never as an alert. */
  hintFailed: string;
  /** «Solo tú y tu mentor» */
  private: string;
  /** Back to the question, to change it. */
  back: string;
  /** The same line where the question is sent first and LiTT works meanwhile («Mientras LiTT trabaja»). */
  sendNoteHeld: string;
  /** The question was sent and LiTT is working: said only once the server says so. */
  workingPreparing: string;
  /** The answer is made and waits for the position. */
  workingReady: string;
  /** The position was saved; the answer is about to show. */
  workingSaved: string;
  /** The position could not be saved. */
  saveFailed: string;
  /** A turn of the round with the counterparty's lawyer: «Responde a la objeción…». */
  roundTitle: string;
  /** What is asked in a round turn, and that the comparison comes when the round is closed. */
  roundWhy: string;
  /** The button of a round turn: «Enviar mi respuesta». */
  roundReveal: string;
  /** The way out of a held turn that was read as a judgment question: «Era tarea de revisión». */
  notReview: string;
  /** Says what it does: the answer shows with no position asked. */
  notReviewWhy: string;
  /** Said once it went through: the answer is on its way, with no position asked. */
  switchedToReview: string;
  /** The placeholder of the composer while the card waits for the position: why it is read-only. */
  composerHeld: string;
  /** The switch did not go through; neutral words, never an error colour. */
  notReviewFailed: string;
  /**
   * The words where the chat was started from a workflow: its work is a draft,
   * so the card asks what it should say, and says «el trabajo», not «la respuesta».
   */
  workflow: {
    title: string;
    workingPreparing: string;
    workingReady: string;
    workingSaved: string;
  };
}

/**
 * «Mientras LiTT trabaja»: where the card stands once the question was sent.
 * `preparing` and `ready` come from the server's own word that the answer is
 * being made or is made (never assumed); `saved` is after the position was stored.
 */
export type TrainingBetWorking = "preparing" | "ready" | "saved";

/** The text a starter writes: «Creo que…» is written «Creo que » (the person goes on from there). */
export function trainingHedgeStart(hedge: string): string {
  // By index, not by pattern: the words come from the catalog but a pattern over them is not needed.
  let end = hedge.length;
  while (end > 0 && (hedge[end - 1] === "…" || hedge[end - 1] === ".")) end -= 1;
  return `${hedge.slice(0, end).trimEnd()} `;
}

/** The level whose starter the text begins with, without regard to case; null for none. */
export function trainingHedgeOf(
  value: string,
  hedges: Record<TrainingConfidenceLevel, string>,
): TrainingConfidenceLevel | null {
  const head = value.trimStart().toLowerCase();
  let found: TrainingConfidenceLevel | null = null;
  let longest = 0;
  for (const level of TRAINING_CONFIDENCE_LEVELS) {
    const start = trainingHedgeStart(hedges[level]).trimEnd().toLowerCase();
    if (head.startsWith(start) && start.length > longest) {
      found = level;
      longest = start.length;
    }
  }
  return found;
}

/** The text with the starter of `level` at its start, in place of any other starter. */
export function withTrainingHedge(
  value: string,
  level: TrainingConfidenceLevel,
  hedges: Record<TrainingConfidenceLevel, string>,
): string {
  const current = trainingHedgeOf(value, hedges);
  const body = current
    ? value.trimStart().slice(trainingHedgeStart(hedges[current]).trimEnd().length).trimStart()
    : value.trimStart();
  return `${trainingHedgeStart(hedges[level])}${body}`;
}

/** How far the position is from what the server accepts: 0 to 1, never a number on screen. */
export function trainingBetProgress(attempt: string): number {
  return Math.min(1, trainingAttemptOwnLength(attempt) / TRAINING_ATTEMPT_MIN_CHARS);
}

/** Which guiding sentence applies: 0 empty, 1 begun, 2 almost, 3 long enough but no starter, 4 ready. */
export function trainingBetMeter(
  attempt: string,
  confidence: TrainingConfidenceLevel | null,
  needsConfidence: boolean,
): 0 | 1 | 2 | 3 | 4 {
  const length = trainingAttemptOwnLength(attempt);
  if (length === 0) return 0;
  if (!isTrainingAttemptReady(attempt)) return length < TRAINING_ATTEMPT_MIN_CHARS / 2 ? 1 : 2;
  return needsConfidence && confidence === null ? 3 : 4;
}

export interface TrainingBetHint {
  /** Level 1 offers the hint inside the card; level 2 only has it on request. */
  level: 1 | 2;
  /** The rung the next hint would be; null when the ladder is used up. */
  next: 1 | 2 | 3 | null;
  onAsk: () => void;
  /** Hints already given from this card (no chat turn), oldest first. */
  given?: readonly { step: number; text: string }[];
  /** A hint is being prepared. */
  busy?: boolean;
  /** The last ask failed and used no rung. */
  failed?: boolean;
  /**
   * How a hint's text is drawn. A model writes Markdown (bold, lists), so the
   * host passes the same safe renderer as its answers; without it the text is
   * drawn as plain lines.
   */
  renderText?: (text: string) => ReactNode;
}

export function TrainingBetCardUI({
  id,
  attempt,
  onAttemptChange,
  confidence,
  onConfidenceChange,
  needsConfidence = true,
  onReveal,
  onBack,
  voluntary = false,
  working = null,
  hint,
  round = false,
  notReview = null,
  showHold = false,
  holdKind,
  disabled = false,
  workflowRun = false,
  revealOnOpen = false,
  text,
  className,
}: {
  /** Unique within the page: the field, the group and the descriptions are named after it. */
  id: string;
  attempt: string;
  onAttemptChange: (value: string) => void;
  confidence: TrainingConfidenceLevel | null;
  onConfidenceChange: (level: TrainingConfidenceLevel) => void;
  /** False from a server that predates the thermometer: no starters are drawn and none is needed. */
  needsConfidence?: boolean;
  /** «Ver la respuesta». The host runs the checks and sends. */
  onReveal: () => void;
  /** Leave the card and go back to the question. */
  onBack?: () => void;
  /** The person asked to state a position at level 2: the title says so. */
  voluntary?: boolean;
  /**
   * The question was already sent and LiTT works on the answer: the line that
   * says so replaces «al enviarla, LiTT responde», the way back to the
   * question and the hint go (both are about a question not yet sent).
   */
  working?: TrainingBetWorking | null;
  hint?: TrainingBetHint | null;
  /**
   * A turn of the round with the counterparty's lawyer: the card asks for the
   * answer to the objection («Responde a la objeción…»), not for a position
   * before seeing the answer (a round has no comparison per turn).
   */
  round?: boolean;
  /**
   * «Era tarea de revisión»: where the question was already sent and LiTT works,
   * the way out of a turn that was read as a judgment question. Absent where the
   * mentor does not let the pupil mark review tasks.
   */
  notReview?: { onSwitch: () => void; busy?: boolean; failed?: boolean } | null;
  /** A send (or a hint) was refused for what the position still lacks: says which. */
  showHold?: boolean;
  /** What was refused: the send, or a hint. */
  holdKind?: "reveal" | "hint";
  disabled?: boolean;
  /** The chat was started from a workflow: the card speaks of its work (a draft), not of an answer. */
  workflowRun?: boolean;
  /**
   * The card has just opened inside a composer that may be short of room:
   * scroll it into view and to its own top, so it starts with its title.
   */
  revealOnOpen?: boolean;
  text: TrainingBetText;
  className?: string;
}) {
  const reactId = useId();
  const cardRef = useRef<HTMLElement>(null);
  // Opening is the moment the title must be in view: a composer short of room
  // (the matter chat, a phone) used to cut it off. Runs once, when it opens.
  useEffect(() => {
    if (!revealOnOpen) return;
    const card = cardRef.current;
    if (!card) return;
    card.scrollTop = 0;
    card.scrollIntoView?.({ block: "nearest" });
  }, [revealOnOpen]);
  // A refusal (the position is missing) is said beside the field: bring both into view, above the sticky actions.
  const fieldBoxRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const holdOn = showHold && !(isTrainingAttemptReady(attempt) && !(needsConfidence && confidence === null));
  useRevealInScroll(fieldBoxRef, holdOn ? `hold-${holdKind ?? ""}` : null, actionsRef);
  // A hint that arrives (or «preparing…», or its failure) lands above the sticky actions: bring it into view the same way.
  const newestHintRef = useRef<HTMLDivElement>(null);
  const hintStatusRef = useRef<HTMLParagraphElement>(null);
  const hintNoteRef = useRef<HTMLParagraphElement>(null);
  const hintsGiven = hint?.given?.length ?? 0;
  // The line that follows the newest hint («¿Te sirve otra?», «Ya usaste las 3 pistas.») is read with it,
  // but the hint is read first: it is revealed last, and from its first line when it does not fit with the line.
  useRevealInScroll(hintNoteRef, hintsGiven > 0 ? hintsGiven : null, actionsRef);
  useRevealInScroll(newestHintRef, hintsGiven > 0 ? hintsGiven : null, actionsRef, { keepStart: true });
  useRevealInScroll(hintStatusRef, hint?.busy ? "busy" : hint?.failed ? "failed" : null, actionsRef);
  const titleId = `${id}-title`;
  const fieldId = `${id}-field`;
  const groupId = `${id}-group`;
  const meterId = `${id}-meter`;
  const holdId = `${id}-hold`;
  const radioName = `${id}-${reactId}`;
  const ready = isTrainingAttemptReady(attempt);
  const starterMissing = needsConfidence && confidence === null;
  const meter = trainingBetMeter(attempt, confidence, needsConfidence);
  const progress = Math.round(trainingBetProgress(attempt) * 100);
  const complete = ready && !starterMissing;
  // A position that was saved is final: the card only waits for the answer.
  const locked = disabled || working === "saved";
  const hold =
    showHold && !complete
      ? !ready
        ? holdKind === "hint"
          ? text.holdHint
          : text.holdText
        : text.holdHedge
      : null;
  const change = (value: string) => {
    onAttemptChange(value);
    // Writing the starter by hand is choosing it.
    const written = trainingHedgeOf(value, text.hedges);
    if (written !== null && written !== confidence) onConfidenceChange(written);
  };
  return (
    <section
      ref={cardRef}
      aria-labelledby={titleId}
      data-slot="training-bet-card"
      className={twMerge(
        clsx(
          "flex min-w-0 flex-col gap-3 rounded-lg border border-border bg-background/70 px-4 py-4 text-left",
          className,
        ),
      )}
    >
      <h3 id={titleId} className="min-w-0 break-words text-sm font-semibold text-foreground">
        {round ? text.roundTitle : voluntary ? text.titleVoluntary : workflowRun ? text.workflow.title : text.title}
      </h3>
      <p className="min-w-0 break-words text-sm text-muted-foreground">
        {working === "preparing"
          ? (workflowRun ? text.workflow : text).workingPreparing
          : working === "ready"
            ? (workflowRun ? text.workflow : text).workingReady
            : working === "saved"
              ? (workflowRun ? text.workflow : text).workingSaved
              : round
                ? text.roundWhy
                : text.why}
      </p>

      {/* Before the fields: the way out of a misread turn is seen first, with no scrolling inside the card. */}
      {notReview && working && working !== "saved" ? (
        <div data-slot="training-bet-not-review" className="flex min-w-0 flex-col items-start gap-1 border-b border-border pb-3">
          <p id={`${id}-not-review`} className="min-w-0 break-words text-xs text-muted-foreground">
            {text.notReviewWhy}
          </p>
          <button
            type="button"
            disabled={locked || notReview.busy}
            aria-describedby={`${id}-not-review`}
            onClick={notReview.onSwitch}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <ListChecks aria-hidden="true" className="h-4 w-4" />
            {text.notReview}
          </button>
          {notReview.failed ? (
            <p role="status" className="min-w-0 break-words text-xs text-foreground">
              {text.notReviewFailed}
            </p>
          ) : null}
        </div>
      ) : null}

      {needsConfidence ? (
      <div className="flex min-w-0 flex-col gap-1.5">
        <span id={groupId} className="sr-only">
          {text.hedgeGroup}
        </span>
        <div
          role="radiogroup"
          aria-labelledby={groupId}
          aria-required="true"
          className="flex min-w-0 flex-wrap gap-2"
        >
          {TRAINING_CONFIDENCE_LEVELS.map((level) => {
            const checked = confidence === level;
            return (
              <label
                key={level}
                className={clsx(
                  "relative inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-full border px-4 py-2 text-center text-sm transition-[color,background-color,box-shadow]",
                  checked
                    ? "border-interactive-border bg-interactive-soft-strong font-medium text-interactive"
                    : "border-border bg-background text-foreground hover:bg-interactive-soft",
                  "has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-focus/50",
                  locked && "cursor-not-allowed opacity-50 hover:bg-background",
                )}
              >
                <input
                  type="radio"
                  name={radioName}
                  value={level}
                  checked={checked}
                  disabled={locked}
                  onChange={() => {
                    onConfidenceChange(level);
                    onAttemptChange(withTrainingHedge(attempt, level, text.hedges));
                  }}
                  className="absolute inset-0 m-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
                />
                {checked ? <Check aria-hidden="true" className="h-3.5 w-3.5 shrink-0" /> : null}
                <span className="min-w-0 break-words">{text.hedges[level]}</span>
              </label>
            );
          })}
        </div>
      </div>
      ) : null}

      <div ref={fieldBoxRef} className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={fieldId} className="text-sm font-medium text-foreground">
          {text.label}
        </label>
        <textarea
          id={fieldId}
          value={attempt}
          rows={3}
          required
          disabled={locked}
          aria-invalid={hold ? true : undefined}
          aria-describedby={clsx(meterId, hold && holdId)}
          placeholder={text.placeholder}
          onChange={(event) => change(event.target.value)}
          className={clsx(
            "w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-base text-foreground outline-none transition-[color,box-shadow] placeholder:text-muted-foreground",
            "focus-visible:border-focus focus-visible:ring-[3px] focus-visible:ring-focus/30",
            // A refusal here is guidance (write your position first), not a mistake: no error colour.
            "aria-invalid:border-foreground/50",
            "disabled:cursor-not-allowed disabled:opacity-50",
          )}
        />
        <div className="flex min-w-0 items-center gap-3">
          <div
            role="progressbar"
            aria-label={text.progress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={progress}
            aria-valuetext={text.meter[meter]}
            className="h-1.5 w-20 shrink-0 overflow-hidden rounded-full bg-border"
          >
            <div
              aria-hidden="true"
              className="h-full rounded-full bg-foreground transition-[width]"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p id={meterId} aria-live="polite" className="min-w-0 break-words text-xs text-muted-foreground">
            {text.meter[meter]}
          </p>
        </div>
        {hold ? (
          <p id={holdId} role="alert" className="min-w-0 break-words text-sm text-foreground">
            {hold}
          </p>
        ) : null}
      </div>

      {hint && working !== "saved" && hint.given && hint.given.length > 0 ? (
        <div data-slot="training-bet-hint" className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
          {hint.given.map((given, index) => (
            <div
              key={given.step}
              ref={index === hint.given!.length - 1 ? newestHintRef : undefined}
              data-slot="training-bet-hint-text"
              className="min-w-0 space-y-0.5"
            >
              <p className="text-xs font-medium text-foreground">{text.hintGiven(given.step)}</p>
              {hint.renderText ? (
                <div className="min-w-0 break-words text-sm text-foreground [&_ol]:list-decimal [&_ol]:pl-5 [&_p]:my-1 [&_ul]:list-disc [&_ul]:pl-5">
                  {hint.renderText(given.text)}
                </div>
              ) : (
                <p className="min-w-0 whitespace-pre-line break-words text-sm text-foreground">{given.text}</p>
              )}
            </div>
          ))}
        </div>
      ) : null}

      {hint && working !== "saved" ? (
        <>
          {hint.busy ? (
            <p ref={hintStatusRef} role="status" className="text-xs text-muted-foreground">
              {text.hintWorking}
            </p>
          ) : hint.failed ? (
            <p ref={hintStatusRef} role="status" className="text-xs text-muted-foreground">
              {text.hintFailed}
            </p>
          ) : null}
          {hint.next === null ? (
            <p ref={hintNoteRef} className="text-xs text-muted-foreground">
              {text.hintsUsed}
            </p>
          ) : hint.level === 1 || hint.next > 1 ? (
            <p ref={hintNoteRef} className="min-w-0 break-words text-xs text-muted-foreground">
              {hint.next > 1 ? text.hintMore : text.hintOffer}
            </p>
          ) : null}
        </>
      ) : null}

      {/* One row: the single primary («Ver la respuesta») and the hint beside it. It sticks to the bottom of the card's own scroll, so neither is ever below it. */}
      <div
        ref={actionsRef}
        data-slot="training-bet-actions"
        className="sticky -bottom-4 z-10 -mx-4 -mb-4 flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-background px-4 pb-4 pt-3"
      >
        <button
          type="button"
          disabled={locked}
          data-complete={complete ? "true" : "false"}
          aria-describedby={meterId}
          onClick={onReveal}
          className={clsx(
            "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition-[color,background-color,box-shadow]",
            "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50",
            complete
              ? "bg-foreground text-background hover:opacity-90"
              : "border border-border bg-muted text-muted-foreground",
          )}
        >
          <Eye aria-hidden="true" className="h-4 w-4" />
          {round ? text.roundReveal : text.reveal}
        </button>
        {hint && working !== "saved" && hint.next !== null ? (
          <button
            type="button"
            disabled={locked || hint.busy === true}
            onClick={hint.onAsk}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-1 text-sm text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Lightbulb aria-hidden="true" className="h-4 w-4" />
            {hint.next === 1 ? text.hintAsk : text.hintShow(hint.next)}
          </button>
        ) : null}
        {onBack && !working ? (
          <button
            type="button"
            disabled={locked}
            onClick={onBack}
            className="min-h-11 rounded-md px-1 text-sm text-muted-foreground underline underline-offset-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50"
          >
            {text.back}
          </button>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground">
          <Lock aria-hidden="true" className="h-3 w-3" />
          {text.private}
        </span>
      </div>
    </section>
  );
}
