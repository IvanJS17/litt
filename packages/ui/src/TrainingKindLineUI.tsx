import { ListChecks, Target } from "lucide-react";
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
  /** "Review task: no position needed" */
  reviewTitle: string;
  /** The button on a criterion line: "It's a review task". */
  toReview: string;
  /** The button on a review line: "It's a judgment question". */
  toCriterion: string;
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
  className?: string;
}) {
  const review = kind === "verification";
  const shown =
    signals && message
      ? {
          ...signals,
          verbs: originalSignalWords(message, signals.verbs),
          objects: originalSignalWords(message, signals.objects),
        }
      : signals;
  const why = review && shown ? text.reviewWhy(shown) : "";
  const Icon = review ? ListChecks : Target;
  const Other = review ? Target : ListChecks;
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
        <span className="min-w-0 break-words">{review ? text.reviewTitle : text.criterionTitle}</span>
      </span>
      {why ? <span className="min-w-0 break-words">{why}</span> : null}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onSwitch(review ? "criterion" : "verification")}
        className="ml-auto inline-flex min-h-6 items-center gap-1.5 rounded-md text-xs text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Other aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        {review ? text.toCriterion : text.toReview}
      </button>
    </div>
  );
}
