import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrainingVerificationFinding, TrainingVerificationFindings } from "@mike/contracts";
import { TRAINING_FINDINGS_LOOKS_MS, useTrainingFindings } from "./useTrainingFindings";

const row = (ordinal: number, over: Partial<TrainingVerificationFinding> = {}): TrainingVerificationFinding => ({
  ordinal,
  where: `T${ordinal}`,
  finding: `F${ordinal}`,
  source: "S",
  decision: null,
  note: null,
  decided_at: null,
  mentor_verdict: null,
  mentor_note: null,
  ...over,
});
const stored = (findings: TrainingVerificationFinding[]): TrainingVerificationFindings => ({
  turn_kind_id: "turn-1",
  answer_message_id: "msg-1",
  findings,
});

async function flush(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

type Props = Parameters<typeof useTrainingFindings>[0];
const base = (over: Partial<Props>): Props => ({
  messageId: "msg-1",
  enabled: true,
  persisted: true,
  isStreaming: false,
  load: vi.fn().mockResolvedValue(null),
  save: vi.fn(),
  ...over,
});

describe("useTrainingFindings", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("asks nothing when it is disabled, the message has no id, or the answer is still arriving", async () => {
    const load = vi.fn().mockResolvedValue(stored([row(1)]));
    for (const over of [{ enabled: false }, { messageId: null }, { isStreaming: true }]) {
      renderHook(() => useTrainingFindings(base({ load, ...over })));
      await flush(60_000);
    }
    expect(load).not.toHaveBeenCalled();
  });

  it("reads the decisions already made, keyed by ordinal", async () => {
    const load = vi
      .fn()
      .mockResolvedValue(stored([row(1, { decision: "correct", decided_at: "x" }), row(2), row(3, { decision: "other", note: "mi nota", decided_at: "x" })]));
    const { result } = renderHook(() => useTrainingFindings(base({ load })));
    await flush(0);
    expect(load).toHaveBeenCalledWith("msg-1");
    expect([...result.current.decisions.entries()]).toEqual([
      [1, { decision: "correct", note: null }],
      [3, { decision: "other", note: "mi nota" }],
    ]);
  });

  it("carries the mentor's verdict and note with the decision, and nothing when there is none", async () => {
    const load = vi.fn().mockResolvedValue(
      stored([
        row(1, { decision: "correct", decided_at: "x" }),
        row(2, { decision: "not_error", decided_at: "x", mentor_verdict: "disagree", mentor_note: "Sí era error" }),
        row(3, { decision: "not_error", decided_at: "x", mentor_verdict: "agree" }),
      ]),
    );
    const { result } = renderHook(() => useTrainingFindings(base({ load })));
    await flush(0);
    expect(result.current.decisions.get(1)).toEqual({ decision: "correct", note: null });
    expect(result.current.decisions.get(2)).toEqual({
      decision: "not_error", note: null, mentor: { verdict: "disagree", note: "Sí era error" },
    });
    expect(result.current.decisions.get(3)).toEqual({
      decision: "not_error", note: null, mentor: { verdict: "agree", note: null },
    });
  });

  it("a message that was never streamed here is looked at once", async () => {
    const load = vi.fn().mockResolvedValue(null);
    renderHook(() => useTrainingFindings(base({ load })));
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("an answer that just finished is looked at again while the server writes the findings, then it stops", async () => {
    const load = vi.fn().mockResolvedValueOnce(null).mockResolvedValue(stored([row(1, { decision: "correct", decided_at: "x" })]));
    const { result, rerender } = renderHook((props: Props) => useTrainingFindings(props), {
      initialProps: base({ load, isStreaming: true }),
    });
    rerender(base({ load, isStreaming: false }));
    await flush(0);
    expect(load).toHaveBeenCalledTimes(1);
    expect(result.current.decisions.size).toBe(0);
    await flush(TRAINING_FINDINGS_LOOKS_MS[1]);
    expect(load).toHaveBeenCalledTimes(2);
    expect(result.current.decisions.get(1)).toEqual({ decision: "correct", note: null });
    await flush(60_000);
    expect(load).toHaveBeenCalledTimes(2);
  });

  it("a failed read never takes the chat down", async () => {
    const load = vi.fn().mockRejectedValue(new Error("down"));
    const { result } = renderHook(() => useTrainingFindings(base({ load })));
    await flush(0);
    expect(result.current.decisions.size).toBe(0);
  });

  it("saves a decision, shows it at once and keeps what the server answers", async () => {
    const load = vi.fn().mockResolvedValue(stored([row(1), row(2)]));
    const save = vi.fn().mockResolvedValue(row(2, { decision: "other", note: "n", decided_at: "x" }));
    const { result } = renderHook(() => useTrainingFindings(base({ load, save })));
    await flush(0);
    let pending!: Promise<void>;
    act(() => {
      pending = result.current.decide(2, { decision: "other", note: "n" });
    });
    expect(result.current.decisions.get(2)).toEqual({ decision: "other", note: "n" });
    await act(async () => pending);
    expect(save).toHaveBeenCalledWith("turn-1", 2, { decision: "other", note: "n" });
    expect(result.current.decisions.get(2)).toEqual({ decision: "other", note: "n" });
  });

  it("puts the decision back as it was, and says why, when the server refuses it", async () => {
    const load = vi.fn().mockResolvedValue(stored([row(1, { decision: "correct", decided_at: "x" })]));
    const failure = new Error("refused");
    const save = vi.fn().mockRejectedValue(failure);
    const { result } = renderHook(() => useTrainingFindings(base({ load, save })));
    await flush(0);
    let error: unknown;
    await act(async () => {
      await result.current.decide(1, { decision: "not_error", note: null }).catch((e) => (error = e));
    });
    expect(error).toBe(failure);
    expect(result.current.decisions.get(1)).toEqual({ decision: "correct", note: null });
  });

  it("deciding before the findings are stored looks once more; if they are still not there, it fails and keeps nothing", async () => {
    const load = vi.fn().mockResolvedValue(null);
    const save = vi.fn();
    const { result } = renderHook(() => useTrainingFindings(base({ load, save })));
    await flush(0);
    let error: unknown;
    await act(async () => {
      await result.current.decide(1, { decision: "correct", note: null }).catch((e) => (error = e));
    });
    expect(error).toBeInstanceOf(Error);
    expect(save).not.toHaveBeenCalled();
    expect(result.current.decisions.size).toBe(0);
    // And when they have arrived by then, it saves.
    load.mockResolvedValue(stored([row(1)]));
    save.mockResolvedValue(row(1, { decision: "correct", decided_at: "x" }));
    await act(async () => {
      await result.current.decide(1, { decision: "correct", note: null });
    });
    expect(save).toHaveBeenCalledWith("turn-1", 1, { decision: "correct", note: null });
  });

  it("in a chat kept on the device decisions stay in memory: nothing is read or saved", async () => {
    const load = vi.fn();
    const save = vi.fn();
    const { result } = renderHook(() => useTrainingFindings(base({ load, save, persisted: false })));
    await flush(60_000);
    await act(async () => {
      await result.current.decide(2, { decision: "other", note: "n" });
    });
    expect(result.current.decisions.get(2)).toEqual({ decision: "other", note: "n" });
    expect(load).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});
