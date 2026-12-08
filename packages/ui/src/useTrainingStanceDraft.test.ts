import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { useState } from "react";
import { useTrainingStanceDraft } from "./useTrainingStanceDraft";

const STANCE = "Procede la rescisión por incumplimiento de la cláusula quinta del contrato.";

function setup(initialKey: string | null) {
  return renderHook(
    ({ draftKey }: { draftKey: string | null }) => {
      const [attempt, setAttempt] = useState("");
      const [confidence, setConfidence] = useState<1 | 2 | 3 | 4 | null>(null);
      useTrainingStanceDraft({ draftKey, attempt, confidence, setAttempt, setConfidence });
      return { attempt, setAttempt, confidence, setConfidence };
    },
    { initialProps: { draftKey: initialKey } },
  );
}

describe("useTrainingStanceDraft", () => {
  beforeEach(() => window.sessionStorage.clear());

  it("keeps what was written for this chat and turn and puts it back after a reload", () => {
    const first = setup("chat-1:msg-1");
    act(() => {
      first.result.current.setAttempt(STANCE);
      first.result.current.setConfidence(3);
    });
    first.unmount();
    const reloaded = setup("chat-1:msg-1");
    expect(reloaded.result.current.attempt).toBe(STANCE);
    expect(reloaded.result.current.confidence).toBe(3);
  });

  it("is per chat and turn: another turn starts empty", () => {
    const first = setup("chat-1:msg-1");
    act(() => first.result.current.setAttempt(STANCE));
    first.unmount();
    expect(setup("chat-1:msg-2").result.current.attempt).toBe("");
  });

  it("restores when the turn becomes known after the composer mounted (a reload reads it from the run)", () => {
    const seeded = setup("chat-1:msg-1");
    act(() => seeded.result.current.setAttempt(STANCE));
    seeded.unmount();
    const late = setup(null);
    expect(late.result.current.attempt).toBe("");
    late.rerender({ draftKey: "chat-1:msg-1" });
    expect(late.result.current.attempt).toBe(STANCE);
  });

  it("forgets the draft once it is sent (the field is emptied)", () => {
    const first = setup("chat-1:msg-1");
    act(() => first.result.current.setAttempt(STANCE));
    act(() => first.result.current.setAttempt(""));
    first.unmount();
    expect(window.sessionStorage.length).toBe(0);
    expect(setup("chat-1:msg-1").result.current.attempt).toBe("");
  });

  it("writes nothing while there is no turn to key it on", () => {
    const first = setup(null);
    act(() => first.result.current.setAttempt(STANCE));
    expect(window.sessionStorage.length).toBe(0);
  });

  it("ignores a stored value it cannot read", () => {
    window.sessionStorage.setItem("litt:stance-draft:chat-1:msg-1", "{not json");
    expect(setup("chat-1:msg-1").result.current.attempt).toBe("");
  });
});
