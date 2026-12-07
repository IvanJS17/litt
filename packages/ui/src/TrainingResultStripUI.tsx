"use client";

import { useId, useRef, useState } from "react";
import { clsx } from "clsx";
import { ChevronDown } from "lucide-react";
import { twMerge } from "tailwind-merge";
import {
  isUndeliveredModeNote,
  TrainingNoteUI,
  type TrainingNoteText,
  type TrainingNoteView,
} from "./TrainingNoteUI";

// LiTT training (docs/training.md, «La respuesta primero»): the result of a
// pasante's turn, drawn BELOW the assistant's answer as one plain line («Coincidiste,
// con un apoyo flojo.») and a native disclosure. The note used to sit between the
// question and the answer and pushed the answer off screen (on a phone, out of it).
// The detail the strip folds is the note itself: the approach, the contrast, the
// verdict, the fixed «why» line and the optional basis question with «Contestar
// aquí». Same data, same readers as the note; this component only draws it.
// Status is carried by words, never by colour alone.

export interface TrainingResultStripText {
  /** The accessible name of the strip: «Tu postura frente a la respuesta». */
  region: string;
  /** «Ver en qué» */
  show: string;
  /** «Ocultar» */
  hide: string;
  /** Said while the contrast is being made. */
  pending: string;
  /** Said when it could not be made. */
  failed: string;
  /** The line of a closed round with the counterparty's lawyer: «Cómo salió la ronda». */
  roundReady: string;
  /** Said while the closing of a round is being made. */
  roundPending: string;
  /** Said when the closing of a round could not be made. */
  roundFailed: string;
  /** A ready contrast with no verdict to put in words. */
  ready: string;
  /** «Te faltó:» */
  missing: string;
  /** «Qué hacer:» */
  nextStep: string;
  lines: {
    coincide: string;
    coincideSolid: string;
    coincideWeak: string;
    coincideWrong: string;
    parcial: string;
    /** The conclusion matched, the support did not. */
    parcialBasis: string;
    noCoincide: string;
  };
  /** The words of the folded detail. */
  note: TrainingNoteText;
}

/** The one line a note comes down to, and whether it is a status still to settle. */
export function trainingStripLine(
  note: TrainingNoteView,
  text: TrainingResultStripText,
): { text: string; status: boolean } {
  const noteText = text.note;
  if (isUndeliveredModeNote(note)) return { text: noteText.notDelivered, status: false };
  if (note.mode === "hint" || note.mode === "counterpart") {
    return { text: noteText.mode[note.mode](note.step ?? 1), status: false };
  }
  // The close of a round is a round's account, not a comparison with one answer.
  if (note.mode === "counterpart_close") {
    if (note.contrast_status === "pending") return { text: text.roundPending, status: true };
    if (note.contrast_status === "failed") return { text: text.roundFailed, status: false };
    return { text: text.roundReady, status: false };
  }
  if (note.contrast_status === "pending") return { text: text.pending, status: true };
  if (note.contrast_status === "failed") return { text: text.failed, status: false };
  if (note.contrast_status === "skipped") return { text: text.ready, status: false };
  const verdict = note.effective_verdict ?? null;
  const foundation = note.foundation ?? null;
  const lines = text.lines;
  if (verdict === "coincide") {
    return {
      text:
        foundation === "solid"
          ? lines.coincideSolid
          : foundation === "weak"
            ? lines.coincideWeak
            : foundation === "wrong"
              ? lines.coincideWrong
              : lines.coincide,
      status: false,
    };
  }
  if (verdict === "parcial") {
    return { text: note.right_for_wrong_reason ? lines.parcialBasis : lines.parcial, status: false };
  }
  if (verdict === "no_coincide") return { text: lines.noCoincide, status: false };
  return { text: text.ready, status: false };
}

/**
 * «Te faltó» and «Qué hacer», when the ready contrast carried them. A note
 * written before them, or a model that gave none, has neither: nothing drawn.
 */
export function trainingStripSteps(
  note: TrainingNoteView,
  text: TrainingResultStripText,
): { label: string; text: string }[] {
  if (note.contrast_status !== "ready" || note.mode) return [];
  const missing = note.missing?.trim();
  const next = note.next_step?.trim();
  return [
    ...(missing ? [{ label: text.missing, text: missing }] : []),
    ...(next ? [{ label: text.nextStep, text: next }] : []),
  ];
}

function StepLines({
  steps,
  className,
}: {
  steps: { label: string; text: string }[];
  className?: string;
}) {
  return (
    <div data-slot="training-result-strip-steps" className={twMerge(clsx("flex min-w-0 flex-col gap-1", className))}>
      {steps.map((step) => (
        <p key={step.label} className="min-w-0 break-words text-sm text-foreground">
          <span className="font-medium text-muted-foreground">{step.label}</span> {step.text}
        </p>
      ))}
    </div>
  );
}

export function TrainingResultStripUI({
  note,
  text,
  onAnswer,
  level,
  revealInset = 192,
  className,
}: {
  note: TrainingNoteView;
  text: TrainingResultStripText;
  /** Saves the answer to the basis question, for the note (only the author's host passes it). */
  onAnswer?: (noteId: string, answer: string) => Promise<void>;
  /**
   * The pasante's level: at level 1 «Te faltó» and «Qué hacer» are in the strip,
   * at level 2 the strip is its line alone and they are folded. Defaults to the
   * level the note carries, and to level 1 when neither is known.
   */
  level?: 1 | 2 | null;
  /**
   * Pixels at the bottom of the thread that a floating composer covers: opening
   * the detail scrolls it clear of them. The Word pane passes its composer's height.
   */
  revealInset?: number;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const detailId = useId();
  const stripRef = useRef<HTMLElement>(null);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    // Opening is the person's own action: bring what they opened into view above
    // a composer that floats over the thread (`revealInset` leaves room for it).
    // Arriving or settling never scrolls anything.
    if (next && typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => stripRef.current?.scrollIntoView?.({ block: "nearest" }));
    }
  };
  const line = trainingStripLine(note, text);
  const steps = trainingStripSteps(note, text);
  const stepsFolded = (level ?? note.level ?? 1) === 2;
  return (
    <section
      ref={stripRef}
      aria-label={text.region}
      data-slot="training-result-strip"
      style={{ scrollMarginBottom: revealInset }}
      className={twMerge(
        clsx("min-w-0 rounded-lg border border-border bg-background/70 text-left", className),
      )}
    >
      {/* The line keeps the height of two lines from the moment the strip exists,
          so the status turning into the result moves nothing below it. */}
      <div
        data-slot="training-result-strip-line"
        className="flex min-h-14 min-w-0 items-center justify-between gap-3 px-4 py-2"
      >
        {line.status ? (
          <p role="status" className="min-w-0 break-words text-sm text-muted-foreground">
            {line.text}
          </p>
        ) : (
          <p className="min-w-0 break-words text-sm font-medium text-foreground">{line.text}</p>
        )}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={detailId}
          onClick={toggle}
          className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          {open ? text.hide : text.show}
          <ChevronDown aria-hidden className={clsx("h-4 w-4 transition-transform", open && "rotate-180")} />
        </button>
      </div>
      {steps.length > 0 && !stepsFolded ? (
        <StepLines steps={steps} className="border-t border-border px-4 py-3" />
      ) : null}
      {/* Mounted while closed so a half-written answer survives closing the fold. */}
      <div id={detailId} hidden={!open}>
        {steps.length > 0 && stepsFolded ? (
          <StepLines steps={steps} className="border-t border-border px-4 py-3" />
        ) : null}
        <TrainingNoteUI
          note={note}
          text={text.note}
          onAnswer={onAnswer}
          className="rounded-none border-0 border-t bg-transparent"
        />
      </div>
    </section>
  );
}
