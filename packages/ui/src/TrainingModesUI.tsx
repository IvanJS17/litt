"use client";

import { useState } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";
import type { TrainingTurnMode } from "@mike/contracts";

// LiTT training (docs/training.md, layer 3): what a pasante can ask for
// instead of the answer — a round with the counterparty's lawyer that they
// close for a contrast. Rendered by the web composers and the Word add-in; the
// host passes the words and what the server said was open (`GET
// /training/stage`). The server decides the turn of the round again on every
// turn: this only shows it.
//
// A button sends the turn in that mode (the host runs the same checks as for
// «Enviar»). A HINT is not drawn here and is not a turn: it lives in the card
// «Tu postura» (TrainingBetCardUI) and is asked from it (useTrainingCardHints).

export type TrainingRung = 1 | 2 | 3;

/** What `GET /training/stage` says is open now, as the composer keeps it. */
export interface TrainingModesState {
  modes: readonly TrainingTurnMode[];
  /** The rung the next hint would be (asked from the card); null when the ladder is used up. */
  nextHintLevel: TrainingRung | null;
  /** The turn of the round the next counterpart turn would be; null when the round is full. */
  counterpartNextStep: TrainingRung | null;
}

/** The words of the modes, in the host's language. */
export interface TrainingModesText {
  /** The accessible name of the group. */
  region: string;
  counterpartButton: string;
  /** The same button once the round is open: «Responder a la contraparte (turno 2 de 3)». */
  counterpartReply: (step: TrainingRung) => string;
  /** Neutral line after the offer of the round was clicked with nothing written: «Escribe con qué quieres defender tu postura y pulsa Enviar.» */
  counterpartArmed: string;
  /** Takes the offer back: «Mejor no». */
  counterpartArmedCancel: string;
  /** The composer's placeholder while a round turn is open: «Responde a la objeción de la contraparte…». */
  roundPlaceholder: string;
  counterpartExplain: string;
  /** The compact offer under a criterion answer: «Opcional: probar tu postura con el abogado de la contraparte». */
  counterpartOffer: string;
  /** The small control that unfolds the explanation of the compact offer: «¿Qué es esto?». */
  counterpartWhat: string;
  /** "Turn {step} of 3 with the counterparty's lawyer" */
  counterpartStatus: (step: TrainingRung) => string;
  /** Said when the round is full and only closing it is left. */
  counterpartFull: string;
  closeButton: string;
  closeExplain: string;
}

const BUTTON_CLASS =
  "inline-flex min-h-9 items-center justify-center rounded-md border border-border bg-background/70 px-3 py-1.5 text-sm font-medium text-foreground transition-[color,background-color,box-shadow] hover:bg-interactive-soft focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-background/70";

export function TrainingModesUI({
  id,
  state,
  text,
  onPick,
  disabled = false,
  error,
  compact = false,
  className,
}: {
  /** Unique within the page; the descriptions are named after it. */
  id: string;
  state: TrainingModesState;
  text: TrainingModesText;
  /** Send the turn in this mode. */
  onPick: (mode: TrainingTurnMode) => void;
  disabled?: boolean;
  /** Neutral guidance after a mode was asked for without what it needs: never an error colour, never an alert. */
  error?: string | null;
  /**
   * The round as one optional line (with its explanation folded behind
   * «¿Qué es esto?»), for under a criterion answer, where it must not take the
   * room of the answer it follows.
   */
  compact?: boolean;
  className?: string;
}) {
  const [explained, setExplained] = useState(false);
  const counterpart =
    state.modes.includes("counterpart") && state.counterpartNextStep !== null;
  const close = state.modes.includes("counterpart_close");
  if (state.modes.length === 0) return null;
  if (!state.modes.some((mode) => mode === "counterpart" || mode === "counterpart_close")) return null;

  if (compact && counterpart && state.counterpartNextStep !== null) {
    const whyId = `${id}-why`;
    return (
      <section aria-label={text.region} className={twMerge(clsx("flex min-w-0 flex-col gap-1", className))}>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
          <button
            type="button"
            disabled={disabled}
            aria-describedby={clsx(error && `${id}-error`)}
            onClick={() => onPick("counterpart")}
            className="min-h-8 min-w-0 rounded-md text-left font-medium text-foreground underline underline-offset-2 hover:text-interactive focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {text.counterpartOffer}
          </button>
          <button
            type="button"
            aria-expanded={explained}
            aria-controls={whyId}
            onClick={() => setExplained((open) => !open)}
            className="min-h-8 rounded-md text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-focus/50"
          >
            {text.counterpartWhat}
          </button>
        </div>
        {explained ? (
          <p id={whyId} className="text-xs text-muted-foreground">
            {text.counterpartExplain}{" "}
            <span className="font-medium text-foreground">{text.counterpartStatus(state.counterpartNextStep)}</span>
          </p>
        ) : null}
        {error ? (
          <p id={`${id}-error`} role="status" className="text-xs text-foreground">
            {error}
          </p>
        ) : null}
      </section>
    );
  }

  const counterpartId = `${id}-counterpart`;
  const closeId = `${id}-close`;
  const errorId = `${id}-error`;

  return (
    <section
      aria-label={text.region}
      className={twMerge(clsx("flex min-w-0 flex-col gap-3", className))}
    >
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-3">
        {counterpart && state.counterpartNextStep !== null ? (
          <div className="flex min-w-0 max-w-full flex-col items-start gap-1.5">
            <button
              type="button"
              disabled={disabled}
              aria-describedby={clsx(counterpartId, error && errorId)}
              onClick={() => onPick("counterpart")}
              className={BUTTON_CLASS}
            >
              {close ? text.counterpartReply(state.counterpartNextStep) : text.counterpartButton}
            </button>
            <p id={counterpartId} className="text-xs text-muted-foreground">
              {text.counterpartExplain}{" "}
              <span className="font-medium text-foreground">
                {text.counterpartStatus(state.counterpartNextStep)}
              </span>
            </p>
          </div>
        ) : close ? (
          <p className="text-xs text-muted-foreground">{text.counterpartFull}</p>
        ) : null}
        {close ? (
          <div className="flex min-w-0 max-w-full flex-col items-start gap-1.5">
            <button
              type="button"
              disabled={disabled}
              aria-describedby={clsx(closeId, error && errorId)}
              onClick={() => onPick("counterpart_close")}
              className={BUTTON_CLASS}
            >
              {text.closeButton}
            </button>
            <p id={closeId} className="text-xs text-muted-foreground">
              {text.closeExplain}
            </p>
          </div>
        ) : null}
      </div>
      {error ? (
        <p id={errorId} role="status" className="text-xs text-foreground">
          {error}
        </p>
      ) : null}
    </section>
  );
}
