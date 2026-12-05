import { Info, Target } from "lucide-react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// LiTT training (docs/training.md, "Levels"): at level 2 only the first
// criterion question of a chat owes the pasante's approach. On a later
// question this line says why no approach is asked and offers to give one
// anyway (a voluntary approach is validated, contrasted and counted like an
// owed one). The host decides when to show it and passes the words; the
// server decides again on every turn. Rendered by the web composers and the
// Word add-in.
//
// A polite `status` region; the button is a plain `type="button"` with a
// visible focus ring and a name that says what it does.

/** The words of the line, in the host's language. */
export interface TrainingLevelLineText {
  /** "Level 2: you already stated your position in this chat, so LiTT answers right away." */
  line: string;
  /** "State my position anyway" */
  optIn: string;
}

export function TrainingLevelLineUI({
  text,
  onOptIn,
  disabled = false,
  className,
}: {
  text: TrainingLevelLineText;
  /** The person chose to state their position on this question. */
  onOptIn: () => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <div
      role="status"
      data-training-level-line=""
      className={twMerge(
        clsx(
          "flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-surface-field px-2.5 py-1.5 text-xs text-muted-foreground",
          className,
        ),
      )}
    >
      <span className="inline-flex min-w-0 items-center gap-1.5">
        <Info aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 break-words">{text.line}</span>
      </span>
      <button
        type="button"
        disabled={disabled}
        onClick={onOptIn}
        className="ml-auto inline-flex min-h-6 items-center gap-1.5 rounded-md text-xs text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Target aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
        {text.optIn}
      </button>
    </div>
  );
}
