import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const report = vi.hoisted(() => ({ reportError: vi.fn() }));
vi.mock("../observability/report", () => report);

import {
  installUnexpectedErrorHandlers,
  type LifecycleEffects,
} from "../processLifecycle";

function fakeEffects() {
  return {
    logError: vi.fn<LifecycleEffects["logError"]>(),
    logInfo: vi.fn<LifecycleEffects["logInfo"]>(),
    exit: vi.fn<LifecycleEffects["exit"]>(),
  } satisfies LifecycleEffects;
}

beforeEach(() => {
  vi.useFakeTimers();
  report.reportError.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("installUnexpectedErrorHandlers", () => {
  it("reports the original error and exits non-zero after the stop step", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    const stop = vi.fn(async () => {});
    installUnexpectedErrorHandlers({ stop, effects, target });

    const failure = new Error("boom");
    target.emit("uncaughtException", failure);

    expect(report.reportError).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({ level: "fatal" }),
    );
    expect(effects.logError).not.toHaveBeenCalledWith(failure);
    await vi.advanceTimersByTimeAsync(0);
    expect(stop).toHaveBeenCalledOnce();
    expect(effects.exit).toHaveBeenCalledWith(1);
  });

  it("treats an unhandled rejection the same way, with its reason", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    installUnexpectedErrorHandlers({ stop: async () => {}, effects, target });

    const reason = new Error("rejected");
    target.emit("unhandledRejection", reason, Promise.resolve());

    expect(report.reportError).toHaveBeenCalledWith(
      reason,
      expect.objectContaining({ level: "fatal" }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });

  it("exits at the deadline when the stop step never finishes, and only once", async () => {
    const target = new EventEmitter();
    const effects = fakeEffects();
    installUnexpectedErrorHandlers({
      stop: () => new Promise<void>(() => {}),
      effects,
      target,
      deadlineMs: 2_000,
    });

    target.emit("uncaughtException", new Error("first"));
    target.emit("uncaughtException", new Error("second"));
    await vi.advanceTimersByTimeAsync(1_999);
    expect(effects.exit).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(effects.exit).toHaveBeenCalledTimes(1);
    expect(effects.exit).toHaveBeenCalledWith(1);
  });
});
