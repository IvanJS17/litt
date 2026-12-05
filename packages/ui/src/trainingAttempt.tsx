import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// LiTT training (docs/training.md): the length rules of a pasante's position,
// counted the way the server counts them, and the urgency-pass line. The card
// that takes the position is TrainingBetCardUI.

/** The shortest approach the server accepts, after trimming. */
export const TRAINING_ATTEMPT_MIN_CHARS = 60;
/** The longest one. */
export const TRAINING_ATTEMPT_MAX_CHARS = 4000;

/** Length as the server counts it: Unicode code points, after trimming. */
export function trainingAttemptLength(value: string): number {
  return [...value.trim()].length;
}

/**
 * What the person wrote themselves: the lines quoted by «Responder» (a basis
 * question) do not count towards the minimum, or quoting would be an approach.
 */
export function trainingAttemptOwnLength(value: string): number {
  return trainingAttemptLength(
    value
      .split(/\r?\n/)
      .filter((line) => !line.trimStart().startsWith(">"))
      .join("\n"),
  );
}

export function isTrainingAttemptReady(value: string): boolean {
  return (
    trainingAttemptOwnLength(value) >= TRAINING_ATTEMPT_MIN_CHARS &&
    trainingAttemptLength(value) <= TRAINING_ATTEMPT_MAX_CHARS
  );
}

/**
 * The plain-text line a pasante sees instead of the field while their
 * mentor's urgency pass is in force on the matter (training layer 2). The
 * host writes the sentence, with the end of the pass in its own language.
 */
export function TrainingUrgencyPassLineUI({
  text,
  className,
}: {
  text: string;
  className?: string;
}) {
  return (
    <p className={twMerge(clsx("min-w-0 text-xs text-muted-foreground", className))}>
      {text}
    </p>
  );
}
