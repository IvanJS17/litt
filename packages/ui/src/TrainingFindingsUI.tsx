"use client";

import { clsx } from "clsx";
import { Check, CheckCheck, FileSearch, Info, ListChecks, Loader2, Lock, PenLine, Stamp, TriangleAlert, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { twMerge } from "tailwind-merge";
import type { TrainingFinding } from "@mike/client";
import type { TrainingVerificationDecision } from "@mike/contracts";

// LiTT training, «Tu postura» (docs/training.md, "The findings of a review
// task"): under the answer to a review task, the findings LiTT closed with,
// one by one. The lesson is to verify, not to trust the AI: the pupil checks
// each finding against the document and marks it «Correcto», «No es error» or
// «Otro» (with an optional note). The card never shows the `litt-findings`
// block itself; the host splits it from the answer (`splitTrainingFindings`)
// and passes the findings, what is decided, and where it is saved.
//
// Controlled: `decisions` is what the host knows (by ordinal, 1-based), and
// `onDecide` asks it to save. A decision is a group of toggle buttons
// (`aria-pressed`), so a state is said in words and shape, never by colour
// alone; the arrows move the focus among the three of one finding, and
// Enter/Space decide. «Otro» opens the note at once, with the focus in it.
// The progress is a polite live region; the closing line says what was done.
// Text of the model is drawn as text, wraps, and is never cut.
// Rendered by the web app and the Word add-in, each with its own `labels`.

/** The longest note the server takes with a decision. */
export const TRAINING_FINDING_NOTE_MAX_CHARS = 500;

/** The current mentor's answer on a dismissed finding; it closes the pupil's decision on that finding. */
export type TrainingFindingMentorVerdict = { verdict: "agree" | "disagree"; note: string | null };
export type TrainingFindingDecision = {
  decision: TrainingVerificationDecision;
  note: string | null;
  mentor?: TrainingFindingMentorVerdict;
};
export type TrainingFindingDecisions = ReadonlyMap<number, TrainingFindingDecision>;

/** Everything the card says; the host fills it from the catalog. */
export interface TrainingFindingsLabels {
  title: string;
  why: string;
  /** «LiTT prepara los hallazgos…» */
  preparing: string;
  /** The block could not be read: said instead of the list. */
  unparsed: string;
  progress: (done: number, total: number) => string;
  decisionGroup: (n: number) => string;
  decisions: Record<TrainingVerificationDecision, string>;
  source: (src: string) => string;
  noteLabel: string;
  notePlaceholder: string;
  noteMax: (max: number) => string;
  /** «Tu mentora: bien descartado.» */
  mentorAgree: string;
  /** «Tu mentora: sí era error.» */
  mentorWasError: string;
  /** «Nota de tu mentora» */
  mentorNote: string;
  saveNote: string;
  cancel: string;
  addNote: string;
  editNote: string;
  doneTitle: string;
  doneBody: (counts: { c: number; d: number; o: number }) => string;
  /** The closing line of a chat kept on the device: nothing was saved. */
  doneBodyLocal: (counts: { c: number; d: number; o: number }) => string;
  pending: string;
  pendingLocal: string;
  sealed: string;
  private: string;
  /** A chat kept on the device: the decisions are not saved and the mentor does not see them. */
  localOnly: string;
}

const ORDER: readonly TrainingVerificationDecision[] = ["correct", "not_error", "other"];
const ICONS = { correct: Check, not_error: X, other: PenLine } as const;

const FOCUS_RING = "focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50";

function Note({
  labels,
  ordinal,
  initial,
  onSave,
  onClose,
}: {
  labels: TrainingFindingsLabels;
  ordinal: number;
  initial: string;
  onSave: (note: string | null) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const [draft, setDraft] = useState(initial);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <div className="mt-2 flex min-w-0 flex-col gap-1.5">
      <label htmlFor={`${id}-note-${ordinal}`} className="text-xs font-medium text-gray-700">
        {labels.noteLabel}
      </label>
      <textarea
        id={`${id}-note-${ordinal}`}
        ref={ref}
        rows={2}
        maxLength={TRAINING_FINDING_NOTE_MAX_CHARS}
        value={draft}
        placeholder={labels.notePlaceholder}
        aria-describedby={`${id}-note-${ordinal}-max`}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            onClose();
          }
        }}
        className={clsx(
          "min-h-[3.25rem] w-full min-w-0 resize-y rounded-md border border-gray-300 bg-surface-field px-2.5 py-1.5 text-sm text-gray-900 placeholder:text-gray-500",
          FOCUS_RING,
        )}
      />
      <p id={`${id}-note-${ordinal}-max`} className="text-xs text-gray-600">
        {labels.noteMax(TRAINING_FINDING_NOTE_MAX_CHARS)}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSave(draft.trim() === "" ? null : draft.trim())}
          className={clsx(
            "inline-flex min-h-8 items-center rounded-md border border-gray-300 bg-surface-sheet px-3 py-1 text-xs font-medium text-gray-900 hover:bg-interactive-soft",
            FOCUS_RING,
          )}
        >
          {labels.saveNote}
        </button>
        <button
          type="button"
          onClick={onClose}
          className={clsx(
            "inline-flex min-h-8 items-center rounded-md px-3 py-1 text-xs text-gray-700 underline-offset-2 hover:underline",
            FOCUS_RING,
          )}
        >
          {labels.cancel}
        </button>
      </div>
    </div>
  );
}

function Frame({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={twMerge(
        clsx("flex min-w-0 flex-col gap-3 rounded-lg border border-gray-200 bg-surface-sheet px-4 py-3 text-left", className),
      )}
    >
      {children}
    </div>
  );
}

export function TrainingFindingsUI({
  state,
  findings,
  decisions,
  persisted,
  labels,
  onDecide,
  className,
}: {
  /** `preparing` while the block arrives, `unparsed` when it could not be read, `ready` to decide. */
  state: "preparing" | "ready" | "unparsed";
  findings: readonly TrainingFinding[];
  decisions: TrainingFindingDecisions;
  /** False for a chat kept on the device: the decisions are allowed but not saved, and the card says so. */
  persisted: boolean;
  labels: TrainingFindingsLabels;
  /** Asks the host to save the decision of a finding (1-based) with its note. */
  onDecide: (ordinal: number, change: TrainingFindingDecision) => void | Promise<void>;
  className?: string;
}) {
  const titleId = useId();
  // The note being written: which finding, and the decision it goes with.
  const [editing, setEditing] = useState<{ ordinal: number; decision: TrainingVerificationDecision } | null>(null);
  // Where the focus goes back to when the note closes without saving.
  const [refocus, setRefocus] = useState<number | null>(null);
  const root = useRef<HTMLElement>(null);

  useEffect(() => {
    if (refocus === null) return;
    root.current?.querySelector<HTMLButtonElement>(`[data-finding="${refocus}"] [aria-pressed="true"]`)?.focus();
    setRefocus(null);
  }, [refocus]);

  if (state === "preparing") {
    return (
      <Frame className={className}>
        <p role="status" className="flex items-center gap-2 text-sm text-gray-600">
          <Loader2 aria-hidden="true" className="h-4 w-4 shrink-0 animate-spin motion-reduce:animate-none" />
          {labels.preparing}
        </p>
      </Frame>
    );
  }
  if (state === "unparsed") {
    return (
      <Frame className={className}>
        <p role="status" className="flex items-start gap-2 text-sm text-gray-700">
          <TriangleAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
          <span className="min-w-0 break-words">{labels.unparsed}</span>
        </p>
      </Frame>
    );
  }

  const total = findings.length;
  const done = findings.filter((_, i) => decisions.has(i + 1)).length;
  const count = (which: TrainingVerificationDecision) =>
    findings.filter((_, i) => decisions.get(i + 1)?.decision === which).length;
  const finished = total > 0 && done === total;
  const counts = { c: count("correct"), d: count("not_error"), o: count("other") };

  const decide = (ordinal: number, decision: TrainingVerificationDecision) => {
    const current = decisions.get(ordinal);
    // The mentor answered: that decision is closed.
    if (current?.mentor) return;
    if (current?.decision !== decision) void onDecide(ordinal, { decision, note: current?.note ?? null });
    // «Otro» is the one that asks for a word: the note opens at once.
    if (decision === "other") setEditing({ ordinal, decision });
    else if (editing?.ordinal === ordinal) setEditing(null);
  };

  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (step === 0) return;
    const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button")];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    event.preventDefault();
    buttons[(at + step + buttons.length) % buttons.length]?.focus();
  };

  return (
    <section ref={root} aria-labelledby={titleId} data-training-findings="" className={twMerge(clsx("min-w-0", className))}>
      <Frame>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h4 id={titleId} className="text-sm font-semibold text-gray-900">
            {labels.title}
          </h4>
          <span
            role="status"
            aria-live="polite"
            aria-atomic="true"
            className="inline-flex items-center gap-1.5 rounded-full bg-surface-field px-2 py-0.5 text-xs text-gray-700"
          >
            {done === total ? (
              <CheckCheck aria-hidden="true" className="h-3 w-3 shrink-0" />
            ) : (
              <ListChecks aria-hidden="true" className="h-3 w-3 shrink-0" />
            )}
            {labels.progress(done, total)}
          </span>
        </div>
        <p className="break-words text-xs text-gray-600">{labels.why}</p>
        <ol className="flex min-w-0 flex-col">
          {findings.map((item, index) => {
            const ordinal = index + 1;
            const made = decisions.get(ordinal);
            const writing = editing?.ordinal === ordinal;
            return (
              <li
                key={ordinal}
                data-finding={ordinal}
                className="flex min-w-0 gap-3 border-t border-gray-200 py-3 first:border-t-0 first:pt-0"
              >
                <span aria-hidden="true" className="w-5 shrink-0 pt-0.5 font-mono text-xs text-gray-500">
                  {String(ordinal).padStart(2, "0")}
                </span>
                <div className="min-w-0 flex-1">
                  {item.where ? <p className="break-words text-sm font-semibold text-gray-900">{item.where}</p> : null}
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm text-gray-900">{item.finding}</p>
                  {item.source ? (
                    <p className="mt-1 flex min-w-0 items-start gap-1.5 text-xs text-gray-600">
                      <FileSearch aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
                      <span className="min-w-0 break-words">{labels.source(item.source)}</span>
                    </p>
                  ) : null}
                  <div
                    role="group"
                    aria-label={labels.decisionGroup(ordinal)}
                    onKeyDown={moveFocus}
                    className="mt-2 flex min-w-0 flex-wrap gap-2"
                  >
                    {ORDER.map((option) => {
                      const Icon = ICONS[option];
                      const pressed = made?.decision === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          aria-pressed={pressed}
                          disabled={!!made?.mentor}
                          onClick={() => decide(ordinal, option)}
                          className={clsx(
                            "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                            pressed
                              ? "border-gray-900 bg-gray-900 text-white"
                              : "border-gray-300 bg-surface-sheet text-gray-900 hover:bg-interactive-soft",
                            "disabled:cursor-default disabled:opacity-70 disabled:hover:bg-surface-sheet",
                            FOCUS_RING,
                          )}
                        >
                          <Icon aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
                          {labels.decisions[option]}
                        </button>
                      );
                    })}
                  </div>
                  {writing && editing ? (
                    <Note
                      labels={labels}
                      ordinal={ordinal}
                      initial={made?.note ?? ""}
                      onSave={(note) => {
                        void onDecide(ordinal, { decision: editing.decision, note });
                        setEditing(null);
                      }}
                      onClose={() => {
                        setEditing(null);
                        setRefocus(ordinal);
                      }}
                    />
                  ) : made ? (
                    <div className="mt-2 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs text-gray-700">
                      {made.note ? (
                        <p className="min-w-0 whitespace-pre-wrap break-words">
                          <span className="font-medium text-gray-900">{labels.noteLabel}: </span>
                          {made.note}
                        </p>
                      ) : null}
                      {!made.mentor ? (
                        <button
                          type="button"
                          onClick={() => setEditing({ ordinal, decision: made.decision })}
                          className={clsx(
                            "inline-flex min-h-6 items-center gap-1 rounded-md text-xs text-gray-900 underline underline-offset-2",
                            FOCUS_RING,
                          )}
                        >
                          {!made.note ? <PenLine aria-hidden="true" className="h-3 w-3 shrink-0" /> : null}
                          {made.note ? labels.editNote : labels.addNote}
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                  {made?.mentor ? (
                    <div
                      data-mentor-verdict={made.mentor.verdict}
                      className="mt-2 flex min-w-0 flex-col gap-1 rounded-md border border-gray-200 bg-surface-field px-2.5 py-1.5 text-xs text-gray-900"
                    >
                      <p className="flex min-w-0 items-start gap-1.5 font-medium">
                        {made.mentor.verdict === "disagree" ? (
                          <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
                        ) : (
                          <Check aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
                        )}
                        <span className="min-w-0 break-words">
                          {made.mentor.verdict === "disagree" ? labels.mentorWasError : labels.mentorAgree}
                        </span>
                      </p>
                      {made.mentor.note ? (
                        <p className="min-w-0 whitespace-pre-wrap break-words text-gray-700">
                          <span className="sr-only">{labels.mentorNote}: </span>
                          {made.mentor.note}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
        {finished ? (
          <div role="status" className="flex min-w-0 items-start gap-2 text-sm text-gray-900">
            <CheckCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
            <p className="min-w-0 break-words">
              <strong className="font-semibold">{labels.doneTitle}</strong>{" "}
              {persisted ? labels.doneBody(counts) : labels.doneBodyLocal(counts)}
            </p>
          </div>
        ) : (
          <p className="flex min-w-0 items-start gap-1.5 text-xs text-gray-600">
            <Info aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="min-w-0 break-words">{persisted ? labels.pending : labels.pendingLocal}</span>
          </p>
        )}
        {persisted ? null : (
          <p className="flex min-w-0 items-start gap-1.5 text-xs text-gray-700">
            <TriangleAlert aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="min-w-0 break-words">{labels.localOnly}</span>
          </p>
        )}
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-gray-600">
          <span className="inline-flex min-w-0 items-start gap-1.5">
            <Stamp aria-hidden="true" className="mt-0.5 h-3 w-3 shrink-0" />
            <span className="min-w-0 break-words">{labels.sealed}</span>
          </span>
          {persisted ? (
            <span className="inline-flex items-center gap-1.5">
              <Lock aria-hidden="true" className="h-3 w-3 shrink-0" />
              {labels.private}
            </span>
          ) : null}
        </div>
      </Frame>
    </section>
  );
}
