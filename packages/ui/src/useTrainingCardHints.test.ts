import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TrainingHint } from "@mike/contracts";
import { useTrainingCardHints } from "./useTrainingCardHints";

const POSITION = "Procede la rescisión por incumplimiento de la cláusula quinta del contrato.";
const hint = (step: 1 | 2 | 3, next: 1 | 2 | 3 | null): TrainingHint => ({ id: `h${step}`, step, text: `pista ${step}`, next_hint_level: next });

function setup(over: Partial<Parameters<typeof useTrainingCardHints>[0]> = {}) {
  const send = vi.fn(async () => hint(1, 2));
  const onNeedsPosition = vi.fn();
  const onGiven = vi.fn();
  const props = { chatId: "chat-1", attempt: POSITION, send, stage: { open: true, next: 1 as const }, onNeedsPosition, onGiven, ...over };
  const view = renderHook((p: typeof props) => useTrainingCardHints(p), { initialProps: props });
  return { ...view, send, onNeedsPosition, onGiven, props };
}

describe("useTrainingCardHints", () => {
  it("sends the question and the position to the no-turn route, and keeps the hint for the card", async () => {
    const { result, send, onGiven } = setup();
    expect(result.current.next).toBe(1);
    await act(async () => result.current.ask("  ¿Procede?  "));
    expect(send).toHaveBeenCalledWith({ chat_id: "chat-1", attempt: POSITION, question: "¿Procede?" });
    expect(result.current.given).toEqual([{ step: 1, text: "pista 1" }]);
    expect(result.current.next).toBe(2);
    expect(onGiven).toHaveBeenCalled();
  });

  it("says what the position lacks, and asks nothing, when it is not ready", async () => {
    const { result, send, onNeedsPosition } = setup({ attempt: "corto" });
    await act(async () => result.current.ask("¿Procede?"));
    expect(send).not.toHaveBeenCalled();
    expect(onNeedsPosition).toHaveBeenCalled();
  });

  it("needs a chat that exists: with none it asks nothing", async () => {
    const { result, send } = setup({ chatId: null });
    await act(async () => result.current.ask("¿Procede?"));
    expect(send).not.toHaveBeenCalled();
  });

  it("a failure spends no rung and says so; the three used say so too, never «try again»", async () => {
    const { result, send } = setup();
    send.mockRejectedValueOnce(new Error("network"));
    await act(async () => result.current.ask("¿Procede?"));
    expect(result.current.failed).toBe(true);
    expect(result.current.next).toBe(1);
    send.mockRejectedValueOnce(Object.assign(new Error("x"), { code: "training_hint_limit_reached" }));
    await act(async () => result.current.ask("¿Procede?"));
    expect(result.current.failed).toBe(false);
    expect(result.current.next).toBeNull();
  });

  it("starts again with another chat or on reset", async () => {
    const { result, rerender, props } = setup();
    await act(async () => result.current.ask("¿Procede?"));
    act(() => result.current.reset());
    expect(result.current.given).toEqual([]);
    await act(async () => result.current.ask("¿Procede?"));
    rerender({ ...props, chatId: "chat-2" });
    expect(result.current.given).toEqual([]);
  });
});
