"use client";

import { useEffect, useRef } from "react";

const PREFIX = "litt:stance-draft:";

type Draft = { attempt: string; confidence: 1 | 2 | 3 | 4 | null };

function read(key: string): Draft | null {
  try {
    const raw = window.sessionStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<Draft> | null;
    if (!parsed || typeof parsed.attempt !== "string" || parsed.attempt === "") return null;
    const level = parsed.confidence;
    return { attempt: parsed.attempt, confidence: level === 1 || level === 2 || level === 3 || level === 4 ? level : null };
  } catch {
    return null;
  }
}

function write(key: string, draft: Draft | null) {
  try {
    if (draft) window.sessionStorage.setItem(PREFIX + key, JSON.stringify(draft));
    else window.sessionStorage.removeItem(PREFIX + key);
  } catch {
    // No storage (private mode, quota): the draft lives as long as the page, as before.
  }
}

/**
 * The stance a pupil is writing in the card survives a reload (web and Word
 * share this). It is kept in this tab's `sessionStorage`, on this device only,
 * under the chat and the turn the stance is for (`draftKey`; null while there
 * is none), and goes away when the field is emptied: sending the stance empties
 * it. Nothing is sent to the server before the pupil gives the stance.
 */
export function useTrainingStanceDraft({
  draftKey,
  attempt,
  confidence,
  setAttempt,
  setConfidence,
}: {
  draftKey: string | null;
  attempt: string;
  confidence: 1 | 2 | 3 | 4 | null;
  setAttempt: (attempt: string) => void;
  setConfidence: (confidence: 1 | 2 | 3 | 4 | null) => void;
}) {
  const restoredFor = useRef<string | null>(null);
  const keyRef = useRef(draftKey);
  keyRef.current = draftKey;
  // Put back what this chat and turn kept, once the turn is known.
  useEffect(() => {
    restoredFor.current = draftKey;
    if (!draftKey) return;
    const kept = read(draftKey);
    if (!kept) return;
    setAttempt(kept.attempt);
    if (kept.confidence !== null) setConfidence(kept.confidence);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- restores on the turn only
  }, [draftKey]);
  // Keep what is written from then on.
  useEffect(() => {
    const key = keyRef.current;
    if (!key || restoredFor.current !== key) return;
    write(key, attempt.trim() === "" ? null : { attempt, confidence });
  }, [attempt, confidence]);
}
