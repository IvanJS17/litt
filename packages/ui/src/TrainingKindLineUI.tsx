import { ListChecks, MessageCircleQuestion, Target } from "lucide-react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import { originalSignalWords, type TrainingKindSignals, type TrainingMessageKind } from "@mike/client";

// LiTT training (docs/training.md, "Verification tasks"): the line above the
// composer that says what kind of message a pasante is about to send, and
// switches it with one button. A judgment question (criterion) asks for their
// position first; a review task (verification) does not, and its findings are
// checked afterwards. The host computes the proposal while the person types
// (`proposeMessageKind`), decides when the line is shown (a pasante who may
// mark review tasks) and passes the words; the server decides again on every
// turn. Rendered by the web composers and the Word add-in.
//
// A polite `status` region: the change of kind is announced when the proposal
// changes while typing. The button names the kind it switches to in words
// (never colour alone), is a plain `type="button"` and has a visible focus ring.

/** The words of the line, in the host's language. */
export interface TrainingKindLineText {
  /** "Judgment question: LiTT will ask for your position" */
  criterionTitle: string;
  /** Level 2, after the chat's first position: \"Judgment question: at level 2 LiTT answers right away\". */
  criterionDirectTitle: string;
  /** "Review task: no position needed" */
  reviewTitle: string;
  /** The button on a criterion line: "It's a review task". */
  toReview: string;
  /** The button on a review line: "It's a judgment question". */
  toCriterion: string;
  /** The tabular review's chat: "Consultation: no position needed". */
  consultationTitle: string;
  /** Why a consultation owes nothing: "It asks about the table, not for your judgment." */
  consultationWhy: string;
  /** The same in the assistant, where a consultation is a look-up: "It looks a fact up; it does not ask for your judgment." */
  consultationWhyLookup: string;
  /** The button on a judgment line of the tabular chat: "It's a consultation". */
  toConsultation: string;
  /** Where a mentor, owner or admin marked the work as review: "In this matter, your mentor marked the work as review." */
  markedLine: string;
  /** Why LiTT proposes a judgment question there: "LiTT suggests it because of “risky”."; empty when there is nothing to name. */
  judgmentWhy: (words: readonly string[]) => string;
  /** Why LiTT proposes review: "LiTT suggests it because of 3 documents and “check”…"; empty when there is nothing to name. */
  reviewWhy: (signals: TrainingKindSignals) => string;
}

export function TrainingKindLineUI({
  kind,
  signals,
  message,
  text,
  onSwitch,
  disabled = false,
  alternative = "verification",
  lookup = false,
  direct = null,
  marked = false,
  className,
}: {
  /** The kind the next message will be sent as. */
  kind: TrainingMessageKind;
  /** What the rule saw in the message; said as the reason for review. */
  signals: TrainingKindSignals | null;
  /** The message being written: the signal words are shown as it spells them (with accents). */
  message?: string;
  text: TrainingKindLineText;
  /** The person picked the other kind. */
  onSwitch: (kind: TrainingMessageKind) => void;
  disabled?: boolean;
  /**
   * What the button of a judgment line switches to: "verification" (the review
   * task, the default), "consultation" (the tabular review's chat) or null when
   * the mentor does not let the pupil skip a position: no button then.
   */
  alternative?: "verification" | "consultation" | null;
  /** A consultation in the assistant (a look-up question), not about the tabular review's table. */
  lookup?: boolean;
  /**
   * Level 2, a later judgment question of the chat: LiTT answers right away and
   * asks for no position. The line says so in its own title (it is the only line
   * the composer shows, so it never contradicts another) and keeps the way to
   * state a position anyway. Only a judgment line takes it.
   */
  direct?: { optIn: string; onOptIn: () => void } | null;
  /** The work is marked as review where this runs: the line above the composer says why, so this one does not repeat a reason. */
  marked?: boolean;
  className?: string;
}) {
  const review = kind === "verification";
  const consultation = kind === "consultation";
  const shown =
    signals && message
      ? {
          ...signals,
          verbs: originalSignalWords(message, signals.verbs),
          objects: originalSignalWords(message, signals.objects),
          judgment: originalSignalWords(message, signals.judgment),
        }
      : signals;
  const why = review
    ? marked || !shown
      ? ""
      : text.reviewWhy(shown)
    : consultation
      ? lookup
        ? text.consultationWhyLookup
        : text.consultationWhy
      : alternative !== "verification" && shown
        ? text.judgmentWhy(shown.judgment)
        : "";
  const Icon = review ? ListChecks : consultation ? MessageCircleQuestion : Target;
  // The button always names what it switches to: a consultation or a review
  // task goes back to criterion; a judgment line goes where `alternative` says.
  const target: TrainingMessageKind | null = review || consultation ? "criterion" : alternative;
  const Other = target === "criterion" ? Target : target === "consultation" ? MessageCircleQuestion : ListChecks;
  const buttonText = target === "criterion" ? text.toCriterion : target === "consultation" ? text.toConsultation : text.toReview;
  const directLine = !review && !consultation && direct !== null;
  const title = review
    ? text.reviewTitle
    : consultation
      ? text.consultationTitle
      : directLine
        ? text.criterionDirectTitle
        : text.criterionTitle;
  return (
    <div
      role="status"
      data-training-kind={kind}
      className={twMerge(
        clsx(
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-field px-2.5 py-1.5 text-xs text-muted-foreground",
          className,
        ),
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5 font-medium text-foreground">
        <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 break-words">{title}</span>
      </span>
      {why ? <span className="min-w-0 break-words">{why}</span> : null}
      {directLine ? (
        <button
          type="button"
          disabled={disabled}
          onClick={direct.onOptIn}
          className="ml-auto inline-flex min-h-6 items-center gap-1.5 rounded-md text-xs text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50"
        >
          <Target aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {direct.optIn}
        </button>
      ) : null}
      {target ? (
        <button
          type="button"
          disabled={disabled}
          onClick={() => onSwitch(target)}
          className={clsx(
            "inline-flex min-h-6 items-center gap-1.5 rounded-md text-xs text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50",
            !directLine && "ml-auto",
          )}
        >
          <Other aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
          {buttonText}
        </button>
      ) : null}
    </div>
  );
}
