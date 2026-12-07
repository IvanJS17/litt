"use client";

import { useEffect, useId, useRef, useState } from "react";
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

// LiTT training (docs/training.md): «Contestar aquí» — the answer to the
// optional question about a pasante's basis, written in the note under the
// question. It never goes through the composer: no approach, no mark, no
// turn, no model. The host saves it and, when saving fails, says why (a toast);
// here the field stays open with what was written. Rendered by the web chats
// and the Word add-in; the host passes the words.

/** The shortest answer the server accepts (backend FOUNDATION_ANSWER_MIN). */
export const FOUNDATION_ANSWER_MIN_CHARS = 10;
/** The longest one (backend FOUNDATION_ANSWER_MAX). */
export const FOUNDATION_ANSWER_MAX_CHARS = 2000;

export interface TrainingFoundationAnswerText {
  /** «Contestar aquí» */
  open: string;
  /** The accessible name of «Contestar aquí». */
  openLabel: string;
  /** «Tu respuesta a esta pregunta» */
  label: string;
  /** «Unas líneas bastan.» */
  help: string;
  save: string;
  saving: string;
  cancel: string;
  /** Said in line when saving an empty answer is tried. */
  empty: string;
  tooShort: (min: number) => string;
  /** «Respuesta guardada. La verá tu mentor en tu revisión.» */
  saved: string;
  edit: string;
  editLabel: string;
}

const BUTTON =
  "rounded-md px-2 py-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus";

export function TrainingFoundationAnswerUI({
  noteId,
  saved,
  text,
  onAnswer,
  className,
}: {
  noteId: string;
  /** The answer already saved on the note, if any. */
  saved: string | null;
  text: TrainingFoundationAnswerText;
  /** Saves it for the note and rejects when it could not (the host says why). Absent: read-only. */
  onAnswer?: (noteId: string, answer: string) => Promise<void>;
  className?: string;
}) {
  const [mode, setMode] = useState<"closed" | "open" | "saving">("closed");
  const [draft, setDraft] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  // What this session saved; it wins over the note read before.
  const [justSaved, setJustSaved] = useState<string | null>(null);
  const answer = justSaved ?? saved;
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  const messageId = useId();

  useEffect(() => {
    if (mode === "open" && field.current && document.activeElement !== field.current && !message)
      field.current.focus();
  }, [mode, message]);
  // Opening is the person's own action: the whole box, «Guardar respuesta»
  // included, comes into view (on a phone it opened below the offer and the
  // composer, with the save button out of sight). Once, when it opens.
  const opened = mode !== "closed";
  useEffect(() => {
    if (!opened || typeof requestAnimationFrame !== "function") return;
    const frame = requestAnimationFrame(() => {
      const target = box.current;
      if (!target) return;
      target.scrollIntoView?.({ block: "nearest" });
      // A host that floats its composer over the thread pads the thread's bottom with the
      // composer's height: the box must end above that padding, which is not the scroller's edge.
      for (let parent = target.parentElement; parent; parent = parent.parentElement) {
        if (!/(auto|scroll)/.test(getComputedStyle(parent).overflowY)) continue;
        const padding = parseFloat(getComputedStyle(parent).paddingBottom) || 0;
        const hidden = target.getBoundingClientRect().bottom - (parent.getBoundingClientRect().bottom - padding) + 8;
        if (hidden > 0) parent.scrollTop += hidden;
        break;
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [opened]);
  useEffect(() => {
    if (mode === "closed" && returnFocus.current) {
      returnFocus.current = false;
      opener.current?.focus();
    }
  }, [mode]);

  const begin = () => {
    setDraft(answer ?? "");
    setMessage(null);
    setMode("open");
  };
  const cancel = () => {
    returnFocus.current = true;
    setMessage(null);
    setMode("closed");
  };
  const save = async () => {
    if (!onAnswer || mode === "saving") return;
    const value = draft.trim();
    if (!value) return setMessage(text.empty);
    if (value.length < FOUNDATION_ANSWER_MIN_CHARS)
      return setMessage(text.tooShort(FOUNDATION_ANSWER_MIN_CHARS));
    setMessage(null);
    setMode("saving");
    try {
      await onAnswer(noteId, value);
    } catch {
      setMode("open");
      return;
    }
    setJustSaved(value);
    setMode("closed");
  };

  if (mode === "closed") {
    if (answer) {
      return (
        <div className={twMerge(clsx("min-w-0", className))}>
          <p role="status" className="text-xs font-medium text-muted-foreground">
            {text.saved}
          </p>
          <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-border pl-3 text-sm text-foreground">
            {answer}
          </blockquote>
          {onAnswer ? (
            <button
              ref={opener}
              type="button"
              aria-label={text.editLabel}
              onClick={begin}
              className={clsx(BUTTON, "mt-1 text-interactive underline underline-offset-2 hover:text-interactive-hover")}
            >
              {text.edit}
            </button>
          ) : null}
        </div>
      );
    }
    if (!onAnswer) return null;
    return (
      <div className={twMerge(clsx("min-w-0", className))}>
        <button
          ref={opener}
          type="button"
          aria-label={text.openLabel}
          onClick={begin}
          className={clsx(BUTTON, "text-interactive underline underline-offset-2 hover:text-interactive-hover")}
        >
          {text.open}
        </button>
      </div>
    );
  }

  const saving = mode === "saving";
  return (
    // The whole box (field and buttons) is what a host that floats a composer
    // over the thread keeps clear of it when the field takes the focus.
    <div
      ref={box}
      data-clear-of-composer
      style={{ scrollMarginBottom: 192 }}
      className={twMerge(clsx("flex min-w-0 flex-col gap-1", className))}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !saving) {
          event.stopPropagation();
          cancel();
        }
      }}
    >
      <label htmlFor={`${messageId}-field`} className="text-xs font-medium text-foreground">
        {text.label}
      </label>
      <textarea
        id={`${messageId}-field`}
        ref={field}
        value={draft}
        rows={3}
        maxLength={FOUNDATION_ANSWER_MAX_CHARS}
        disabled={saving}
        aria-invalid={message ? true : undefined}
        aria-describedby={message ? `${messageId}-message` : undefined}
        onChange={(event) => {
          setDraft(event.target.value);
          if (message) setMessage(null);
        }}
        className="w-full min-w-0 resize-y rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      />
      <p className="text-xs text-muted-foreground">{text.help}</p>
      {message ? (
        <p id={`${messageId}-message`} role="alert" className="text-sm text-foreground">
          {message}
        </p>
      ) : null}
      <div className="mt-1 flex flex-wrap gap-2">
        <button
          type="button"
          disabled={saving}
          onClick={() => void save()}
          className={clsx(
            BUTTON,
            "bg-interactive text-interactive-foreground hover:bg-interactive-hover disabled:opacity-60",
          )}
        >
          {saving ? text.saving : text.save}
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={cancel}
          className={clsx(BUTTON, "text-foreground underline underline-offset-2 disabled:opacity-60")}
        >
          {text.cancel}
        </button>
      </div>
    </div>
  );
}
