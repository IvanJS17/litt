import { act, renderHook, waitFor } from "@testing-library/react";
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

  it("with no chat and nowhere to start one, asks nothing", async () => {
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

  describe("the first question, before the chat exists", () => {
    const START = { surface: "chat" as const, project_id: "p1", model: "m1", credential_ref: "user:k" };
    const started = (step: 1 | 2 | 3, next: 1 | 2 | 3 | null): TrainingHint => ({ ...hint(step, next), chat_id: "made-1", model: "m1" });

    it("asks with where to start the chat and the route to pin, and no chat id: still no turn", async () => {
      const { result, send } = setup({ chatId: null, start: START });
      send.mockResolvedValueOnce(started(1, 2));
      await act(async () => result.current.ask("¿Procede?"));
      expect(send).toHaveBeenCalledWith({ attempt: POSITION, question: "¿Procede?", ...START });
      expect(result.current.given).toEqual([{ step: 1, text: "pista 1" }]);
      expect(result.current.next).toBe(2);
    });

    it("keeps the chat the server made: the next hint names it (one ladder), and the host reads it to send the question there", async () => {
      const { result, send } = setup({ chatId: null, start: START });
      send.mockResolvedValueOnce(started(1, 2)).mockResolvedValueOnce(hint(2, 3));
      await act(async () => result.current.ask("¿Procede?"));
      expect(result.current.startedChat).toEqual({ chatId: "made-1", model: "m1" });
      await act(async () => result.current.ask("¿Procede?"));
      expect(send).toHaveBeenLastCalledWith({ chat_id: "made-1", attempt: POSITION, question: "¿Procede?" });
      expect(result.current.given).toHaveLength(2);
    });

    it("forgets the started chat when the host adopts a chat of its own, or on reset", async () => {
      const { result, rerender, props, send } = setup({ chatId: null, start: START });
      send.mockResolvedValue(started(1, 2));
      await act(async () => result.current.ask("¿Procede?"));
      rerender({ ...props, chatId: "made-1" });
      expect(result.current.startedChat).toBeNull();
      expect(result.current.given).toEqual([]);
      rerender({ ...props, chatId: null });
      await act(async () => result.current.ask("¿Procede?"));
      act(() => result.current.reset());
      expect(result.current.startedChat).toBeNull();
    });

    it("an existing chat never sends the start", async () => {
      const { result, send } = setup({ start: START });
      await act(async () => result.current.ask("¿Procede?"));
      expect(send).toHaveBeenCalledWith({ chat_id: "chat-1", attempt: POSITION, question: "¿Procede?" });
    });
  });

  describe("a card that is opened again (reload, second tab, another day)", () => {
    const loaded = (hints: { step: 1 | 2 | 3; text: string }[], next: 1 | 2 | 3 | null) => vi.fn(async () => ({ hints, next_hint_level: next }));

    it("shows the hints the chat already gave and goes on with the next rung", async () => {
      const load = loaded([{ step: 1, text: "pista 1" }], 2);
      const { result } = setup({ load, stage: { open: false, next: null } });
      await waitFor(() => expect(result.current.given).toEqual([{ step: 1, text: "pista 1" }]));
      expect(load).toHaveBeenCalledWith("chat-1");
      expect(result.current.next).toBe(2);
    });

    it("says the three were given when the server says there is no next rung", async () => {
      const load = loaded([{ step: 1, text: "a" }, { step: 2, text: "b" }, { step: 3, text: "c" }], null);
      const { result } = setup({ load });
      await waitFor(() => expect(result.current.given).toHaveLength(3));
      expect(result.current.next).toBeNull();
    });

    it("keeps a hint asked while the list was loading, and does not repeat a rung", async () => {
      let release!: (value: Awaited<ReturnType<ReturnType<typeof loaded>>>) => void;
      const load = vi.fn(() => new Promise<Awaited<ReturnType<ReturnType<typeof loaded>>>>((resolve) => (release = resolve)));
      const { result } = setup({ load });
      await act(async () => result.current.ask("¿Procede?"));
      await act(async () => release({ hints: [{ step: 1, text: "pista 1" }], next_hint_level: 2 }));
      expect(result.current.given).toEqual([{ step: 1, text: "pista 1" }]);
      expect(result.current.next).toBe(2);
    });

    it("loads nothing for a chat that does not exist yet, and asks again for another chat", async () => {
      const load = loaded([], 1);
      const { rerender, props } = setup({ load, chatId: null });
      expect(load).not.toHaveBeenCalled();
      rerender({ ...props, chatId: "chat-2" });
      await waitFor(() => expect(load).toHaveBeenCalledWith("chat-2"));
    });

    it("a list that cannot be read leaves the card as it was: no hint is invented, none is called a failure", async () => {
      const load = vi.fn(async () => {
        throw new Error("network");
      });
      const { result } = setup({ load });
      await act(async () => {});
      expect(result.current.given).toEqual([]);
      expect(result.current.failed).toBe(false);
    });
  });
});
